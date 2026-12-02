import type {
  LoomCliProviderId,
  LoomMediaConfigSaveInput,
  LoomMediaConfigSnapshot,
  LoomMediaModelSpec,
  LoomMediaModelsResult,
  LoomMediaProviderId,
  LoomMediaProviderSpec,
  LoomMediaTestResult,
} from "@loom/contracts/ipc";
import { Button, Spinner } from "@rakazo/ui-web";
import {
  AlertCircle,
  Check,
  ExternalLink,
  Image as ImageIcon,
  RefreshCw,
  Terminal,
  Trash2,
  Video,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ProviderBrandIcon } from "../../components/models/ProviderBrandIcon";
import { SettingsPageHeader } from "../../components/settings/SettingsPageHeader";
import { loomMediaApi } from "../../lib/loom/loom-api-client";

export interface MediaProviderStatusInfo {
  readonly ready: boolean;
  readonly statusLabel: string;
  readonly detailText?: string;
}

export function resolveMediaProviderStatus(
  spec: LoomMediaProviderSpec,
  config: LoomMediaConfigSnapshot,
): MediaProviderStatusInfo {
  const view = config.providers[spec.id];
  if (spec.transport === "cli") {
    const cli =
      spec.id === "codex"
        ? config.cliStatus.codex
        : spec.id === "grok-cli"
          ? config.cliStatus.grok
          : undefined;
    const ready = Boolean(cli?.available || view?.configured);
    const version = cli?.version ?? view?.cliVersion;
    const message = cli?.message ?? view?.cliMessage;
    return {
      ready,
      statusLabel: ready ? (version ? `已就绪 · ${version}` : "已就绪") : "未就绪",
      ...(message ? { detailText: message } : {}),
    };
  }
  const ready = Boolean(view?.configured);
  return {
    ready,
    statusLabel: ready ? (view?.maskedKey ? `已配置 · ${view.maskedKey}` : "已配置") : "未配置",
  };
}

const CAPABILITY_LABELS: Record<string, string> = {
  t2i: "文生图",
  i2i: "图生图",
  cutout: "透明抠图",
  t2v: "文生视频",
  i2v: "图生视频",
  firstlast: "首尾帧",
  omni: "全能参考",
  audio: "含音效",
};

function formatModelCapabilityBadges(model: LoomMediaModelSpec): string[] {
  const out: string[] = [];
  const push = (label: string) => {
    if (label && !out.includes(label)) out.push(label);
  };
  for (const cap of model.caps) {
    push(CAPABILITY_LABELS[cap] ?? cap);
  }
  if (model.imageCapabilities?.imageEdit) push("图生图");
  if (model.imageCapabilities?.transparentBackground) push("透明抠图");
  return out;
}

export function LoomMediaProviderDetailPage({
  providerId,
  hideHeader = false,
  onOpenCliProvider,
  onBack,
}: {
  providerId: LoomMediaProviderId;
  hideHeader?: boolean;
  onOpenCliProvider?: (providerId: LoomCliProviderId) => void;
  onBack: () => void;
}) {
  const [models, setModels] = useState<LoomMediaModelsResult | null>(null);
  const [config, setConfig] = useState<LoomMediaConfigSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<LoomMediaTestResult | null>(null);
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [baseUrlDraft, setBaseUrlDraft] = useState("");
  const [customModelDraft, setCustomModelDraft] = useState("");

  const load = useCallback(
    async (refreshCli = false) => {
      if (refreshCli) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const [m, c] = await Promise.all([
          loomMediaApi.getModels(),
          loomMediaApi.getConfig(refreshCli),
        ]);
        setModels(m);
        setConfig(c);
        const spec = m.providers.find((item) => item.id === providerId);
        const view = c.providers[providerId];
        setBaseUrlDraft(view?.baseUrl ?? spec?.defaultBaseUrl ?? "");
        setCustomModelDraft(view?.model ?? "");
      } catch (err) {
        setError(err instanceof Error ? err.message : "加载媒体服务商详情失败");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [providerId],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  const spec = useMemo(
    () => models?.providers.find((item) => item.id === providerId) ?? null,
    [models, providerId],
  );

  const imageModels = useMemo(
    () => (models?.image ?? []).filter((m) => m.provider === providerId),
    [models, providerId],
  );

  const videoModels = useMemo(
    () => (models?.video ?? []).filter((m) => m.provider === providerId),
    [models, providerId],
  );

  const savePatch = async (patch: LoomMediaConfigSaveInput, message: string) => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await loomMediaApi.saveConfig(patch);
      setConfig(updated);
      setNotice(message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存配置失败");
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    if (!spec) return;
    setTesting(true);
    setTestResult(null);
    setError(null);
    try {
      const result = await loomMediaApi.testProvider({
        provider: spec.id,
        ...(spec.transport === "api" && apiKeyDraft.trim() ? { apiKey: apiKeyDraft.trim() } : {}),
        ...(spec.transport === "api" && baseUrlDraft.trim()
          ? { baseUrl: baseUrlDraft.trim() }
          : {}),
        ...(spec.transport === "api" && spec.supportsCustomModel && customModelDraft.trim()
          ? { model: customModelDraft.trim() }
          : {}),
      });
      setTestResult(result);
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : "连通性测试失败",
      });
    } finally {
      setTesting(false);
    }
  };

  if (loading) {
    return (
      <div data-testid="loom-media-provider-detail">
        {!hideHeader ? (
          <div className="mb-6">
            <SettingsPageHeader title="创作引擎" onBack={onBack} />
          </div>
        ) : null}
        <div className="flex items-center gap-2 py-8 text-body-sm text-muted-foreground">
          <Spinner className="size-4" />
          <span>正在加载引擎状态与模型能力…</span>
        </div>
      </div>
    );
  }

  if (!spec || !config) {
    return (
      <div data-testid="loom-media-provider-detail">
        {!hideHeader ? (
          <div className="mb-6">
            <SettingsPageHeader title="创作引擎" onBack={onBack} />
          </div>
        ) : null}
        <p role="alert" className="text-body-sm text-destructive">
          {error || `未找到创作引擎：${providerId}`}
        </p>
      </div>
    );
  }

  const view = config.providers[spec.id];
  const status = resolveMediaProviderStatus(spec, config);
  const aspects = models?.aspects ?? [];
  const resolutions = models?.resolutions ?? [];
  const videoLengthsSec = models?.videoLengthsSec ?? [];
  const allProviderModels: Array<{ kind: "image" | "video"; model: LoomMediaModelSpec }> = [
    ...imageModels.map((model) => ({ kind: "image" as const, model })),
    ...videoModels.map((model) => ({ kind: "video" as const, model })),
  ];

  return (
    <div data-testid="loom-media-provider-detail">
      {!hideHeader ? (
        <div className="mb-6">
          <SettingsPageHeader
            title={spec.label}
            subtitle={spec.transport === "cli" ? "本机 CLI 引擎 · 免 API Key" : "云端 API 引擎"}
            onBack={onBack}
          />
        </div>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="mb-4 rounded-xl bg-destructive/10 px-3.5 py-2.5 text-body-sm text-destructive"
        >
          {error}
        </p>
      ) : null}

      {notice ? (
        <p
          role="status"
          className="mb-4 flex items-center gap-1.5 rounded-xl bg-emerald-500/10 px-3.5 py-2.5 text-body-sm text-emerald-700 dark:text-emerald-400"
        >
          <Check className="size-4 shrink-0" />
          <span>{notice}</span>
        </p>
      ) : null}

      {/* 1. Connection & Diagnostics Card */}
      <section className="rounded-2xl border border-border/60 bg-card/95 p-4 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:bg-card dark:shadow-none">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <ProviderBrandIcon
                providerId={spec.id}
                name={spec.label}
                kind={spec.transport === "cli" ? "cli" : "media"}
              />
              <span className="text-body-sm font-semibold text-foreground">连接与检测</span>
              {status.ready ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-muted/60 px-2.5 py-0.5 font-mono text-[12px] text-foreground">
                  <span className="size-1.5 rounded-full bg-emerald-500" />
                  {status.statusLabel}
                </span>
              ) : (
                <span className="rounded-full bg-muted px-2.5 py-0.5 text-[12px] text-muted-foreground">
                  {status.statusLabel}
                </span>
              )}
            </div>
            <p className="mt-1 text-label text-muted-foreground">
              {status.detailText || spec.hint}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {spec.transport === "cli" ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={refreshing || testing}
                onClick={() => void load(true)}
                className="rounded-full"
              >
                <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} />
                <span>重新检测</span>
              </Button>
            ) : null}
            <Button
              type="button"
              data-testid="loom-media-test-button"
              variant="secondary"
              size="sm"
              disabled={testing || saving}
              onClick={() => void handleTest()}
              className="rounded-full"
            >
              {testing ? <Spinner className="size-3.5" /> : <Zap className="size-3.5" />}
              <span>{testing ? "测试中…" : "测试连接"}</span>
            </Button>
          </div>
        </div>

        {testResult ? (
          <div
            role={testResult.ok ? "status" : "alert"}
            data-testid="loom-media-test-result"
            className={`mt-3 flex items-start gap-2 rounded-xl px-3 py-2 text-body-sm ${
              testResult.ok
                ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                : "bg-destructive/10 text-destructive"
            }`}
          >
            {testResult.ok ? (
              <Check className="mt-0.5 size-4 shrink-0" />
            ) : (
              <AlertCircle className="mt-0.5 size-4 shrink-0" />
            )}
            <span className="min-w-0 flex-1 break-words">
              {testResult.message}
              {typeof testResult.latencyMs === "number" ? ` (${testResult.latencyMs}ms)` : ""}
            </span>
          </div>
        ) : null}
      </section>

      {/* 2. Configuration or CLI Setup Guide */}
      {spec.transport === "api" ? (
        <section className="mt-5 rounded-2xl border border-border/60 bg-card/95 p-4 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:bg-card dark:shadow-none">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h4 className="text-body-sm font-semibold text-foreground">API 凭证与接入点</h4>
            {spec.docsUrl ? (
              <a
                href={spec.docsUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-label text-muted-foreground hover:text-foreground"
              >
                <span>获取密钥</span>
                <ExternalLink className="size-3" />
              </a>
            ) : null}
          </div>
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-label text-muted-foreground">API Key</span>
              <input
                type="password"
                value={apiKeyDraft}
                onChange={(e) => setApiKeyDraft(e.target.value)}
                placeholder={
                  view?.configured
                    ? `已保存 (${view.maskedKey ?? "***"})，输入新密钥可覆盖`
                    : `输入 ${spec.label} API Key`
                }
                className="h-9 rounded-xl border border-border bg-background px-3 text-body-sm text-foreground outline-none focus:border-ring"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-label text-muted-foreground">Base URL（可选）</span>
              <input
                type="text"
                value={baseUrlDraft}
                onChange={(e) => setBaseUrlDraft(e.target.value)}
                placeholder={spec.defaultBaseUrl ?? "https://..."}
                className="h-9 rounded-xl border border-border bg-background px-3 text-body-sm text-foreground outline-none focus:border-ring"
              />
            </label>

            {spec.supportsCustomModel ? (
              <label className="flex flex-col gap-1">
                <span className="text-label text-muted-foreground">自定义模型 ID</span>
                <input
                  type="text"
                  value={customModelDraft}
                  onChange={(e) => setCustomModelDraft(e.target.value)}
                  placeholder={spec.customModelPlaceholder ?? "例如：gpt-image-1"}
                  className="h-9 rounded-xl border border-border bg-background px-3 text-body-sm text-foreground outline-none focus:border-ring"
                />
              </label>
            ) : null}

            <div className="mt-1 flex items-center justify-between gap-2">
              {view?.configured ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={saving}
                  onClick={() =>
                    void savePatch(
                      { providers: { [spec.id]: { clearKey: true } } },
                      `已清除 ${spec.label} 密钥`,
                    )
                  }
                  className="gap-1.5 text-destructive hover:text-destructive"
                >
                  <Trash2 className="size-3.5" />
                  <span>清除密钥</span>
                </Button>
              ) : (
                <span />
              )}
              <Button
                type="button"
                size="sm"
                disabled={saving}
                onClick={() => {
                  const patch: LoomMediaConfigSaveInput = {
                    providers: {
                      [spec.id]: {
                        ...(apiKeyDraft.trim() ? { apiKey: apiKeyDraft.trim() } : {}),
                        baseUrl: baseUrlDraft.trim() || null,
                        ...(spec.supportsCustomModel
                          ? { model: customModelDraft.trim() || null }
                          : {}),
                      },
                    },
                  };
                  void savePatch(patch, `已保存 ${spec.label} 媒体配置`).then(() => {
                    setApiKeyDraft("");
                  });
                }}
                className="rounded-full px-4"
              >
                {saving ? "保存中…" : "保存配置"}
              </Button>
            </div>
          </div>
        </section>
      ) : (
        <section className="mt-5 rounded-2xl border border-border/60 bg-card/95 p-4 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:bg-card dark:shadow-none">
          <div className="flex items-center gap-2 text-body-sm font-semibold text-foreground">
            <Terminal className="size-4 text-muted-foreground" />
            <span>本机 CLI 接入说明</span>
          </div>
          {spec.id === "codex" ? (
            <>
              <ol className="mt-2.5 list-decimal space-y-1.5 ps-4 text-body-sm text-muted-foreground">
                <li>确认本机已安装 Codex CLI，且终端运行 `codex --version` 正常。</li>
                <li>
                  若显示未登录，在终端执行 `codex login` 完成订阅账号授权即可免 Key 生图与抠图。
                </li>
              </ol>
              {onOpenCliProvider ? (
                <div className="mt-3">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => onOpenCliProvider("codex")}
                    className="rounded-full"
                  >
                    管理 Codex CLI 安装与登录
                  </Button>
                </div>
              ) : null}
            </>
          ) : (
            <>
              <ol className="mt-2.5 list-decimal space-y-1.5 ps-4 text-body-sm text-muted-foreground">
                <li>确认本机已安装 Grok CLI，且终端运行 `grok --version` 正常。</li>
                <li>
                  在终端完成登录或配置 `XAI_API_KEY`，即可免网关使用文生图、文生视频与图生视频。
                </li>
                <li>
                  若本机未安装 Grok CLI，可返回并在「xAI Grok / 火山方舟 / OpenRouter」API
                  引擎中配置密钥。
                </li>
              </ol>
              {onOpenCliProvider ? (
                <div className="mt-3">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => onOpenCliProvider("grok")}
                    className="rounded-full"
                  >
                    管理 Grok CLI 安装与登录
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </section>
      )}

      {/* 3. Supported Models & Default Selection */}
      {allProviderModels.length > 0 ? (
        <section className="mt-6">
          <h4 className="mb-2.5 px-0.5 text-label font-semibold text-muted-foreground">
            可用模型与能力
          </h4>
          {(imageModels.length > 0 && (aspects.length > 0 || resolutions.length > 0)) ||
          (videoModels.length > 0 && videoLengthsSec.length > 0) ? (
            <div
              data-testid="loom-media-specs-strip"
              className="mb-3 flex flex-col gap-2 rounded-2xl border border-border/60 bg-card/95 px-4 py-3 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:bg-card dark:shadow-none"
            >
              {imageModels.length > 0 && aspects.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 text-label">
                  <span className="shrink-0 font-medium text-muted-foreground">画幅比例</span>
                  {aspects.map((aspect) => (
                    <span
                      key={aspect}
                      className="rounded-full bg-muted/60 px-2 py-0.5 font-mono text-[11px] text-foreground"
                    >
                      {aspect}
                    </span>
                  ))}
                </div>
              ) : null}
              {imageModels.length > 0 && resolutions.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 text-label">
                  <span className="shrink-0 font-medium text-muted-foreground">图像分辨率</span>
                  {resolutions.map((res) => (
                    <span
                      key={res}
                      className="rounded-full bg-muted/60 px-2 py-0.5 font-mono text-[11px] text-foreground"
                    >
                      {res}
                    </span>
                  ))}
                </div>
              ) : null}
              {videoModels.length > 0 && videoLengthsSec.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 text-label">
                  <span className="shrink-0 font-medium text-muted-foreground">视频时长</span>
                  {videoLengthsSec.map((sec) => (
                    <span
                      key={sec}
                      className="rounded-full bg-muted/60 px-2 py-0.5 font-mono text-[11px] text-foreground"
                    >
                      {`${sec}s`}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
          <ul className="overflow-hidden divide-y divide-border/50 rounded-2xl border border-border/60 bg-card/95 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:bg-card dark:shadow-none">
            {allProviderModels.map(({ kind, model }) => {
              const isDefault =
                kind === "image"
                  ? config.defaultImageModel === model.id
                  : config.defaultVideoModel === model.id;
              const caps = formatModelCapabilityBadges(model);
              return (
                <li
                  key={model.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {kind === "image" ? (
                        <ImageIcon className="size-3.5 shrink-0 text-muted-foreground" />
                      ) : (
                        <Video className="size-3.5 shrink-0 text-muted-foreground" />
                      )}
                      <span className="text-body-sm font-semibold text-foreground">
                        {model.label}
                      </span>
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                        {kind === "image" ? "生图" : "视频"}
                      </span>
                    </div>
                    {model.hint ? (
                      <p className="mt-0.5 text-label text-muted-foreground">{model.hint}</p>
                    ) : null}
                    {caps.length > 0 ? (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {caps.map((cap) => (
                          <span
                            key={cap}
                            className="rounded-full border border-border/60 bg-muted/40 px-2 py-0.5 text-[11px] text-muted-foreground"
                          >
                            {cap}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant={isDefault ? "default" : "secondary"}
                    disabled={saving || isDefault}
                    onClick={() =>
                      void savePatch(
                        kind === "image"
                          ? { defaultImageModel: model.id }
                          : { defaultVideoModel: model.id },
                        `已将 ${model.label} 设为默认${kind === "image" ? "生图" : "生视频"}模型`,
                      )
                    }
                    className="shrink-0 rounded-full"
                  >
                    {isDefault ? "当前默认" : "设为默认"}
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
