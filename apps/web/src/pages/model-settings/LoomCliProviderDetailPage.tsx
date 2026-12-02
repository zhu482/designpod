import type {
  LoomCliActionKind,
  LoomCliEnvVarInput,
  LoomCliJobRecord,
  LoomCliPromptCacheTtl,
  LoomCliProviderId,
  LoomCliProviderStatus,
} from "@loom/contracts/ipc";
import { Button, Spinner, Switch } from "@rakazo/ui-web";
import {
  AlertCircle,
  ArrowUpCircle,
  Check,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  LogIn,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ProviderBrandIcon } from "../../components/models/ProviderBrandIcon";
import { SettingsPageHeader } from "../../components/settings/SettingsPageHeader";
import { loomCliProvidersApi } from "../../lib/loom/loom-api-client";

interface EnvRowDraft {
  readonly id: string;
  readonly key: string;
  readonly value: string;
  readonly sensitive: boolean;
  readonly stored: boolean;
}

let envRowSeq = 0;
function nextEnvRowId(): string {
  envRowSeq += 1;
  return `cli-env-${envRowSeq}`;
}

function toEnvDrafts(provider: LoomCliProviderStatus): EnvRowDraft[] {
  return provider.envVars.map((item) => ({
    id: nextEnvRowId(),
    key: item.key,
    value: item.value,
    sensitive: item.sensitive,
    stored: item.stored,
  }));
}

export function LoomCliProviderDetailPage({
  providerId,
  hideHeader = false,
  onChanged,
  onBack,
}: {
  providerId: LoomCliProviderId;
  hideHeader?: boolean;
  onChanged?: () => void;
  onBack: () => void;
}) {
  const [provider, setProvider] = useState<LoomCliProviderStatus | null>(null);
  const [managementEnabled, setManagementEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [togglingEnabled, setTogglingEnabled] = useState(false);
  const [savingAdvanced, setSavingAdvanced] = useState(false);
  const [savingEnv, setSavingEnv] = useState(false);
  const [startingAction, setStartingAction] = useState<LoomCliActionKind | null>(null);
  const [job, setJob] = useState<LoomCliJobRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const [promptCacheTtl, setPromptCacheTtl] = useState<LoomCliPromptCacheTtl>("default");
  const [compactTokensText, setCompactTokensText] = useState("");
  const [envRows, setEnvRows] = useState<EnvRowDraft[]>([]);

  const applyProviderState = useCallback((found: LoomCliProviderStatus) => {
    setProvider(found);
    setPromptCacheTtl(found.advanced.promptCacheTtl ?? "default");
    setCompactTokensText(
      typeof found.advanced.compactWindowTokens === "number"
        ? String(found.advanced.compactWindowTokens)
        : "",
    );
    setEnvRows(toEnvDrafts(found));
  }, []);

  const load = useCallback(
    async (checkUpdates = false) => {
      if (checkUpdates) {
        setCheckingUpdates(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const snapshot = await loomCliProvidersApi.list(checkUpdates);
        setManagementEnabled(snapshot.managementEnabled);
        const found = snapshot.providers.find((item) => item.id === providerId) ?? null;
        if (found) {
          applyProviderState(found);
        }
        const running = snapshot.activeJobs.find((item) => item.providerId === providerId);
        if (running) {
          setJob(running);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "加载本机 CLI 详情失败");
      } finally {
        setLoading(false);
        setCheckingUpdates(false);
      }
    },
    [applyProviderState, providerId],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    if (job?.status !== "running") return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      void loomCliProvidersApi
        .getJob(job.jobId)
        .then((nextJob) => {
          if (cancelled) return;
          setJob(nextJob);
          if (nextJob.status !== "running") {
            void load(false);
          }
        })
        .catch(() => undefined);
    }, 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [job, load]);

  const handleAction = async (action: LoomCliActionKind) => {
    setStartingAction(action);
    setError(null);
    setNotice(null);
    try {
      const started = await loomCliProvidersApi.startAction(providerId, action);
      setJob(started);
      if (started.status !== "running") {
        await load(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "启动 CLI 任务失败");
    } finally {
      setStartingAction(null);
    }
  };

  const handleCancelJob = async () => {
    if (job?.status !== "running") return;
    try {
      const cancelled = await loomCliProvidersApi.cancelJob(job.jobId);
      setJob(cancelled);
      await load(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "取消任务失败");
    }
  };

  const handleSaveAdvanced = async () => {
    setSavingAdvanced(true);
    setError(null);
    setNotice(null);
    try {
      const trimmedTokens = compactTokensText.trim();
      const parsedTokens = trimmedTokens ? Number.parseInt(trimmedTokens, 10) : null;
      const updated = await loomCliProvidersApi.saveConfig(providerId, {
        advanced: {
          promptCacheTtl,
          compactWindowTokens:
            parsedTokens !== null && Number.isFinite(parsedTokens) ? parsedTokens : null,
        },
      });
      applyProviderState(updated);
      setNotice("已保存 CLI 高级参数");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存 CLI 高级参数失败");
    } finally {
      setSavingAdvanced(false);
    }
  };

  const handleSaveEnvVars = async () => {
    setSavingEnv(true);
    setError(null);
    setNotice(null);
    try {
      const payload: LoomCliEnvVarInput[] = envRows
        .filter((row) => row.key.trim().length > 0)
        .map((row) => ({
          key: row.key.trim().toUpperCase(),
          value: row.sensitive && row.stored && !row.value.trim() ? null : row.value,
          sensitive: row.sensitive,
        }));
      const updated = await loomCliProvidersApi.saveConfig(providerId, { envVars: payload });
      applyProviderState(updated);
      setNotice("已加密保存自定义环境变量");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存环境变量失败");
    } finally {
      setSavingEnv(false);
    }
  };

  if (loading) {
    return (
      <div data-testid="loom-cli-provider-detail">
        {!hideHeader ? (
          <div className="mb-6">
            <SettingsPageHeader title="本机 CLI 引擎" onBack={onBack} />
          </div>
        ) : null}
        <div className="flex items-center gap-2 py-8 text-body-sm text-muted-foreground">
          <Spinner className="size-4" />
          <span>正在检测 CLI 版本与登录状态…</span>
        </div>
      </div>
    );
  }

  if (!provider) {
    return (
      <div data-testid="loom-cli-provider-detail">
        {!hideHeader ? (
          <div className="mb-6">
            <SettingsPageHeader title="本机 CLI 引擎" onBack={onBack} />
          </div>
        ) : null}
        <p role="alert" className="text-body-sm text-destructive">
          {error || `未找到 CLI 引擎：${providerId}`}
        </p>
      </div>
    );
  }

  const jobRunning = job?.status === "running" || startingAction !== null;

  return (
    <div data-testid="loom-cli-provider-detail">
      {!hideHeader ? (
        <div className="mb-6">
          <SettingsPageHeader
            title={provider.name}
            subtitle={`${provider.binary} · 本机 CLI 运行时`}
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

      {/* Card 1: Installation, Updates & Sign-in */}
      <section className="rounded-2xl border border-border/60 bg-card/95 p-4 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:bg-card dark:shadow-none">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <ProviderBrandIcon providerId={provider.id} name={provider.name} kind="cli" />
              <span className="text-body-sm font-semibold text-foreground">运行状态与认证</span>
              {provider.installed ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-muted/60 px-2.5 py-0.5 font-mono text-[12px] text-foreground">
                  <span
                    className={`size-1.5 rounded-full ${
                      provider.loggedIn ? "bg-emerald-500" : "bg-amber-500"
                    }`}
                  />
                  {provider.version ? `v${provider.version}` : "已安装"}
                </span>
              ) : (
                <span className="rounded-full bg-muted px-2.5 py-0.5 text-[12px] text-muted-foreground">
                  未安装
                </span>
              )}
              {provider.updateAvailable && provider.latestVersion ? (
                <span className="rounded-full bg-primary px-2.5 py-0.5 text-[11px] font-medium text-primary-foreground">
                  可更新 · v{provider.latestVersion}
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-label text-muted-foreground">{provider.authSummary}</p>
            <p className="mt-0.5 text-label text-muted-foreground/85">{provider.description}</p>
          </div>
          <a
            href={provider.docsUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex shrink-0 items-center gap-1 text-label text-muted-foreground hover:text-foreground"
          >
            <span>官方文档</span>
            <ExternalLink className="size-3" />
          </a>
        </div>

        {!managementEnabled ? (
          <p className="mt-3 rounded-xl bg-muted/60 px-3 py-2 text-label text-muted-foreground">
            当前部署已关闭应用内 CLI 管理，请在宿主机终端手动安装或登录。
          </p>
        ) : (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {!provider.installed && provider.managedInstallSupported ? (
              <Button
                type="button"
                size="sm"
                data-testid="loom-cli-install-button"
                disabled={jobRunning}
                onClick={() => void handleAction("install")}
                className="rounded-full"
              >
                {startingAction === "install" ? (
                  <Spinner className="size-3.5" />
                ) : (
                  <Download className="size-3.5" />
                )}
                <span>一键安装</span>
              </Button>
            ) : null}

            {provider.installed && provider.managedInstallSupported ? (
              <Button
                type="button"
                size="sm"
                data-testid="loom-cli-update-button"
                variant={provider.updateAvailable ? "default" : "secondary"}
                disabled={jobRunning}
                onClick={() => void handleAction("update")}
                className="rounded-full"
              >
                {startingAction === "update" ? (
                  <Spinner className="size-3.5" />
                ) : (
                  <ArrowUpCircle className="size-3.5" />
                )}
                <span>{provider.updateAvailable ? "立即升级" : "更新 CLI"}</span>
              </Button>
            ) : null}

            {provider.installed ? (
              <Button
                type="button"
                size="sm"
                data-testid="loom-cli-login-button"
                variant={provider.loggedIn ? "secondary" : "default"}
                disabled={jobRunning}
                onClick={() => void handleAction("login")}
                className="rounded-full"
              >
                {startingAction === "login" ? (
                  <Spinner className="size-3.5" />
                ) : (
                  <LogIn className="size-3.5" />
                )}
                <span>{provider.loggedIn ? "重新登录" : "一键登录"}</span>
              </Button>
            ) : null}

            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={checkingUpdates || jobRunning}
              onClick={() => void load(true)}
              className="rounded-full"
            >
              <RefreshCw className={`size-3.5 ${checkingUpdates ? "animate-spin" : ""}`} />
              <span>检查更新</span>
            </Button>

            {provider.installed && provider.managedInstallSupported ? (
              <Button
                type="button"
                size="sm"
                data-testid="loom-cli-uninstall-button"
                variant="ghost"
                disabled={jobRunning}
                onClick={() => void handleAction("uninstall")}
                className="ms-auto rounded-full text-destructive hover:text-destructive"
              >
                <Trash2 className="size-3.5" />
                <span>卸载 CLI</span>
              </Button>
            ) : null}
          </div>
        )}

        {/* Live Action Job Output */}
        {job ? (
          <div
            data-testid="loom-cli-job-panel"
            className="mt-4 rounded-xl border border-border/60 bg-muted/40 p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-label font-medium text-foreground">
                {job.status === "running" ? (
                  <Spinner className="size-3.5" />
                ) : job.status === "succeeded" ? (
                  <Check className="size-3.5 text-emerald-500" />
                ) : (
                  <AlertCircle className="size-3.5 text-destructive" />
                )}
                <span className="font-mono">{job.commandLabel}</span>
                <span className="rounded-full bg-card px-2 py-0.5 text-[11px] text-muted-foreground">
                  {job.status === "running"
                    ? "执行中"
                    : job.status === "succeeded"
                      ? "已完成"
                      : job.status === "cancelled"
                        ? "已取消"
                        : "执行失败"}
                </span>
              </div>
              {job.status === "running" ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => void handleCancelJob()}
                  className="h-7 rounded-full px-2.5 text-destructive hover:text-destructive"
                >
                  <X className="size-3.5" />
                  <span>取消</span>
                </Button>
              ) : null}
            </div>

            {job.verificationUrl || job.deviceCode ? (
              <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-xl border border-border/60 bg-card px-3 py-2 text-body-sm">
                {job.verificationUrl ? (
                  <a
                    href={job.verificationUrl}
                    target="_blank"
                    rel="noreferrer"
                    data-testid="loom-cli-auth-url"
                    className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-2"
                  >
                    <span>打开授权登录页面</span>
                    <ExternalLink className="size-3.5" />
                  </a>
                ) : null}
                {job.deviceCode ? (
                  <button
                    type="button"
                    data-testid="loom-cli-device-code"
                    onClick={() => {
                      void navigator.clipboard?.writeText(job.deviceCode ?? "");
                      setCopiedCode(true);
                      window.setTimeout(() => setCopiedCode(false), 1500);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1 font-mono text-[12px] font-medium text-primary-foreground"
                  >
                    <span>授权码：{job.deviceCode}</span>
                    <Copy className="size-3" />
                    {copiedCode ? <span>已复制</span> : null}
                  </button>
                ) : null}
              </div>
            ) : null}

            {job.error ? <p className="mt-2 text-label text-destructive">{job.error}</p> : null}

            {job.logs.length > 0 ? (
              <pre className="rk-scroll mt-2 max-h-40 overflow-auto rounded-lg bg-background/80 p-2.5 font-mono text-[11px] leading-relaxed text-muted-foreground">
                {job.logs.join("\n")}
              </pre>
            ) : null}
          </div>
        ) : null}

        <div className="mt-4 flex items-center justify-between gap-3 border-t border-border/50 pt-3.5">
          <div className="min-w-0">
            <div className="text-body-sm font-medium text-foreground">加入对话模型列表</div>
            <p className="mt-0.5 text-label text-muted-foreground">
              {!provider.runtimeSupported
                ? provider.id === "codex"
                  ? "Codex CLI 已通过「生图与视频」与 ChatGPT 订阅接入提供对话和生图能力。"
                  : "该 CLI 当前仅在本机工具面板管理，暂不支持直接进入对话选择器。"
                : !provider.installed || !provider.loggedIn
                  ? "完成本机安装与登录后，即可开启或关闭该 CLI 进入对话模型列表。"
                  : provider.enabled
                    ? "已启用：主模型与会话模型下拉中可直接选用该 CLI。"
                    : "已停用：保留本机安装与登录状态，但不会出现在模型选择列表中。"}
            </p>
          </div>
          <Switch
            checked={provider.enabled}
            disabled={
              togglingEnabled ||
              !provider.runtimeSupported ||
              !provider.installed ||
              !provider.loggedIn
            }
            aria-label="加入对话模型列表"
            data-testid="loom-cli-detail-enable-switch"
            onCheckedChange={(checked) => {
              setTogglingEnabled(true);
              setError(null);
              setNotice(null);
              void loomCliProvidersApi
                .saveConfig(provider.id, { enabled: checked })
                .then((updated) => {
                  applyProviderState(updated);
                  setNotice(
                    checked ? "已将该 CLI 加入对话模型列表" : "已将此 CLI 从模型列表中停用",
                  );
                  onChanged?.();
                })
                .catch((err) => {
                  setError(err instanceof Error ? err.message : "更新 CLI 启用状态失败");
                })
                .finally(() => setTogglingEnabled(false));
            }}
          />
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-border/50 pt-3 text-[12px] text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Terminal className="size-3" />
            安装：<code className="font-mono text-foreground">{provider.installCommand}</code>
          </span>
          <span className="inline-flex items-center gap-1">
            登录：<code className="font-mono text-foreground">{provider.loginCommand}</code>
          </span>
        </div>
      </section>

      {/* Card 2: CLI Advanced Settings (Prompt Cache / Compact Window) */}
      {provider.supportsPromptCache || provider.supportsCompactWindow ? (
        <section
          data-testid="loom-cli-advanced-section"
          className="mt-5 rounded-2xl border border-border/60 bg-card/95 p-4 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:bg-card dark:shadow-none"
        >
          <div className="mb-3 flex items-center gap-2 text-body-sm font-semibold text-foreground">
            <SlidersHorizontal className="size-4 text-muted-foreground" />
            <span>运行时高级参数</span>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {provider.supportsPromptCache ? (
              <label className="flex flex-col gap-1">
                <span className="text-label text-muted-foreground">提示词缓存保留时长</span>
                <select
                  value={promptCacheTtl}
                  onChange={(e) => setPromptCacheTtl(e.target.value as LoomCliPromptCacheTtl)}
                  className="h-9 rounded-xl border border-border bg-background px-3 text-body-sm text-foreground outline-none focus:border-ring"
                >
                  <option value="default">默认（CLI 自身策略）</option>
                  <option value="5m">5 分钟（5m）</option>
                  <option value="1h">1 小时（1h）</option>
                </select>
              </label>
            ) : null}
            {provider.supportsCompactWindow ? (
              <label className="flex flex-col gap-1">
                <span className="text-label text-muted-foreground">
                  上下文自动压缩阈值（Tokens）
                </span>
                <input
                  type="number"
                  min={16000}
                  max={1000000}
                  step={1000}
                  value={compactTokensText}
                  onChange={(e) => setCompactTokensText(e.target.value)}
                  placeholder="留空则使用 CLI 默认窗口"
                  className="h-9 rounded-xl border border-border bg-background px-3 text-body-sm text-foreground outline-none focus:border-ring"
                />
              </label>
            ) : null}
          </div>
          <div className="mt-3 flex justify-end">
            <Button
              type="button"
              size="sm"
              data-testid="loom-cli-save-advanced"
              disabled={savingAdvanced}
              onClick={() => void handleSaveAdvanced()}
              className="rounded-full px-4"
            >
              {savingAdvanced ? "保存中…" : "保存高级参数"}
            </Button>
          </div>
        </section>
      ) : null}

      {/* Card 3: Encrypted Custom Environment Variables */}
      <section
        data-testid="loom-cli-env-section"
        className="mt-5 rounded-2xl border border-border/60 bg-card/95 p-4 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:bg-card dark:shadow-none"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="size-4 text-muted-foreground" />
            <span className="text-body-sm font-semibold text-foreground">
              自定义环境变量（加密保存）
            </span>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() =>
              setEnvRows((prev) => [
                ...prev,
                { id: nextEnvRowId(), key: "", value: "", sensitive: false, stored: false },
              ])
            }
            className="rounded-full"
          >
            <Plus className="size-3.5" />
            <span>添加变量</span>
          </Button>
        </div>

        {envRows.length === 0 ? (
          <p className="text-label text-muted-foreground">
            可用于配置代理网关或自定义密钥（如 `ANTHROPIC_BASE_URL` /
            `ANTHROPIC_AUTH_TOKEN`），敏感值仅加密存储、从不回显明文。
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {envRows.map((row) => (
              <div key={row.id} className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={row.key}
                  onChange={(e) =>
                    setEnvRows((prev) =>
                      prev.map((item) =>
                        item.id === row.id ? { ...item, key: e.target.value } : item,
                      ),
                    )
                  }
                  placeholder="VAR_NAME"
                  className="h-9 min-w-[160px] flex-1 rounded-xl border border-border bg-background px-3 font-mono text-body-sm text-foreground outline-none focus:border-ring"
                />
                <input
                  type={row.sensitive ? "password" : "text"}
                  value={row.value}
                  onChange={(e) =>
                    setEnvRows((prev) =>
                      prev.map((item) =>
                        item.id === row.id ? { ...item, value: e.target.value } : item,
                      ),
                    )
                  }
                  placeholder={
                    row.sensitive && row.stored ? "已加密保存（留空保留原值）" : "输入变量值"
                  }
                  className="h-9 min-w-[200px] flex-[1.5] rounded-xl border border-border bg-background px-3 text-body-sm text-foreground outline-none focus:border-ring"
                />
                <label className="inline-flex items-center gap-1.5 text-label text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={row.sensitive}
                    onChange={(e) =>
                      setEnvRows((prev) =>
                        prev.map((item) =>
                          item.id === row.id ? { ...item, sensitive: e.target.checked } : item,
                        ),
                      )
                    }
                  />
                  <span>敏感</span>
                </label>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="删除变量"
                  onClick={() => setEnvRows((prev) => prev.filter((item) => item.id !== row.id))}
                >
                  <Trash2 className="size-3.5 text-muted-foreground hover:text-destructive" />
                </Button>
              </div>
            ))}
          </div>
        )}

        <div className="mt-3 flex justify-end">
          <Button
            type="button"
            size="sm"
            data-testid="loom-cli-save-env"
            disabled={savingEnv}
            onClick={() => void handleSaveEnvVars()}
            className="rounded-full px-4"
          >
            {savingEnv ? "保存中…" : "保存环境变量"}
          </Button>
        </div>
      </section>
    </div>
  );
}
