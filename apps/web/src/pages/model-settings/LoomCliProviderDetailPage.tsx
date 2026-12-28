import type {
  LoomCliActionKind,
  LoomCliEnvVarInput,
  LoomCliJobRecord,
  LoomCliPromptCacheTtl,
  LoomCliProviderId,
  LoomCliProviderStatus,
} from "@designpod/canvas-contracts/ipc";
import {
  Button,
  Checkbox,
  FailureStateCard,
  humanizeUiError,
  OptionSelect,
  Spinner,
  Switch,
  toast,
} from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import {
  CircleAlert as AlertCircle,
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
import { useConfirm } from "../../components/ConfirmDialog";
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
  const { t } = useLingui();
  const [provider, setProvider] = useState<LoomCliProviderStatus | null>(null);
  const [managementEnabled, setManagementEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [togglingEnabled, setTogglingEnabled] = useState(false);
  const [savingAdvanced, setSavingAdvanced] = useState(false);
  const [savingEnv, setSavingEnv] = useState(false);
  const { confirm, dialog: confirmDialog } = useConfirm();
  const [startingAction, setStartingAction] = useState<LoomCliActionKind | null>(null);
  const [job, setJob] = useState<LoomCliJobRecord | null>(null);
  const [authCodeInput, setAuthCodeInput] = useState("");
  const [submittingInput, setSubmittingInput] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
        setError(err instanceof Error ? err.message : t`Failed to load local CLI details`);
      } finally {
        setLoading(false);
        setCheckingUpdates(false);
      }
    },
    [applyProviderState, providerId, t],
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
            setAuthCodeInput("");
            void load(false);
            if (nextJob.status === "succeeded") {
              toast.success(
                nextJob.action === "login" ? t`Sign-in complete` : t`CLI task completed`,
              );
              onChanged?.();
            }
          }
        })
        .catch(() => undefined);
    }, 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [job, load, onChanged, t]);

  const handleAction = async (action: LoomCliActionKind) => {
    setStartingAction(action);
    setAuthCodeInput("");
    setError(null);
    try {
      const started = await loomCliProvidersApi.startAction(providerId, action);
      setJob(started);
      if (started.status !== "running") {
        await load(false);
        if (started.status === "succeeded") {
          onChanged?.();
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t`Failed to start CLI task`);
    } finally {
      setStartingAction(null);
    }
  };

  const handleSubmitAuthCode = async () => {
    if (job?.status !== "running") return;
    const trimmed = authCodeInput.trim();
    if (!trimmed) return;
    setSubmittingInput(true);
    setError(null);
    try {
      const updated = await loomCliProvidersApi.submitJobInput(job.jobId, trimmed);
      setJob(updated);
      setAuthCodeInput("");
    } catch (err) {
      setError(err instanceof Error ? err.message : t`Failed to submit authorization code`);
    } finally {
      setSubmittingInput(false);
    }
  };

  const handleCancelJob = async () => {
    if (job?.status !== "running") return;
    try {
      const cancelled = await loomCliProvidersApi.cancelJob(job.jobId);
      setJob(cancelled);
      await load(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : t`Failed to cancel task`);
    }
  };

  const handleSaveAdvanced = async () => {
    setSavingAdvanced(true);
    setError(null);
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
      toast.success(t`Saved CLI advanced settings`);
    } catch (err) {
      setError(err instanceof Error ? err.message : t`Failed to save CLI advanced settings`);
    } finally {
      setSavingAdvanced(false);
    }
  };

  const handleSaveEnvVars = async () => {
    setSavingEnv(true);
    setError(null);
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
      toast.success(t`Encrypted and saved custom environment variables`);
    } catch (err) {
      setError(err instanceof Error ? err.message : t`Failed to save environment variables`);
    } finally {
      setSavingEnv(false);
    }
  };

  if (loading) {
    return (
      <div data-testid="loom-cli-provider-detail">
        {!hideHeader ? (
          <div className="mb-6">
            <SettingsPageHeader title={t`Local CLI Engine`} onBack={onBack} />
          </div>
        ) : null}
        <div className="flex items-center gap-2 py-8 text-body-sm text-muted-foreground">
          <Spinner className="size-4" />
          <span>{t`Checking CLI version and sign-in status…`}</span>
        </div>
      </div>
    );
  }

  if (!provider) {
    return (
      <div data-testid="loom-cli-provider-detail">
        {!hideHeader ? (
          <div className="mb-6">
            <SettingsPageHeader title={t`Local CLI Engine`} onBack={onBack} />
          </div>
        ) : null}
        <p role="alert" className="text-body-sm text-destructive">
          {error || t`CLI engine not found: ${providerId}`}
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
            subtitle={t`${provider.binary} · Local CLI runtime`}
            onBack={onBack}
          />
        </div>
      ) : null}

      {error ? (
        <FailureStateCard
          variant="bar"
          className="mb-4"
          error={error}
          reason={humanizeUiError(error)}
          onDismiss={() => setError(null)}
        />
      ) : null}

      {/* Card 1: Installation, Updates & Sign-in */}
      <section className="rounded-2xl border border-border/60 bg-card/95 p-4 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:bg-card dark:shadow-none">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <ProviderBrandIcon providerId={provider.id} name={provider.name} kind="cli" />
              <span className="text-body-sm font-semibold text-foreground">
                {t`Status & Authentication`}
              </span>
              {provider.installed ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-muted/60 px-2.5 py-0.5 font-mono text-label text-foreground">
                  <span
                    className={`size-1.5 rounded-full ${
                      provider.loggedIn || provider.authOptional ? "bg-emerald-500" : "bg-amber-500"
                    }`}
                  />
                  {provider.version
                    ? !provider.loggedIn && provider.authOptional
                      ? t`v${provider.version} · Ready (no login required)`
                      : `v${provider.version}`
                    : !provider.loggedIn && provider.authOptional
                      ? t`Ready (no login required)`
                      : t`Installed`}
                </span>
              ) : (
                <span className="rounded-full bg-muted px-2.5 py-0.5 text-label text-muted-foreground">
                  {t`Not installed`}
                </span>
              )}
              {provider.updateAvailable && provider.latestVersion ? (
                <span className="rounded-full bg-primary px-2.5 py-0.5 text-caption font-medium text-primary-foreground">
                  {t`Update · v${provider.latestVersion}`}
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
            <span>{t`Docs`}</span>
            <ExternalLink className="size-3" />
          </a>
        </div>

        {!managementEnabled ? (
          <p className="mt-3 rounded-xl bg-muted/60 px-3 py-2 text-label text-muted-foreground">
            {t`In-app CLI management is disabled in this deployment. Please install or sign in from the host terminal.`}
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
                <span>{t`Install`}</span>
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
                <span>{provider.updateAvailable ? t`Upgrade now` : t`Update CLI`}</span>
              </Button>
            ) : null}

            {provider.installed && provider.loginSupported !== false ? (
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
                <span>{provider.loggedIn ? t`Sign in again` : t`Sign in`}</span>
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
              <span>{t`Check updates`}</span>
            </Button>

            {provider.installed && provider.managedInstallSupported && provider.uninstallCommand ? (
              <Button
                type="button"
                size="sm"
                data-testid="loom-cli-uninstall-button"
                variant="ghost"
                disabled={jobRunning}
                onClick={async () => {
                  const ok = await confirm({
                    title: t`Uninstall ${provider.name} CLI?`,
                    description: t`This will run the local uninstall command to remove the CLI engine. Bots or tasks relying on it will stop working.`,
                    confirmLabel: t`Uninstall`,
                  });
                  if (!ok) return;
                  void handleAction("uninstall");
                }}
                className="ms-auto rounded-full text-destructive hover:text-destructive"
              >
                <Trash2 className="size-3.5" />
                <span>{t`Uninstall CLI`}</span>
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
                <span className="rounded-full bg-card px-2 py-0.5 text-caption text-muted-foreground">
                  {job.status === "running"
                    ? t`Running`
                    : job.status === "succeeded"
                      ? t`Completed`
                      : job.status === "cancelled"
                        ? t`Cancelled`
                        : t`Failed`}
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
                  <span>{t`Cancel`}</span>
                </Button>
              ) : null}
            </div>

            {job.verificationUrl || job.deviceCode || job.awaitingInput ? (
              <div className="mt-2.5 flex flex-col gap-2.5 rounded-xl border border-border/60 bg-card px-3 py-2.5 text-body-sm">
                <div className="flex flex-wrap items-center gap-2">
                  {job.verificationUrl ? (
                    <a
                      href={job.verificationUrl}
                      target="_blank"
                      rel="noreferrer"
                      data-testid="loom-cli-auth-url"
                      className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1 text-label font-medium text-primary-foreground hover:opacity-90"
                    >
                      <span>
                        {job.awaitingInput
                          ? t`1. Open authorization page`
                          : t`Open authorization page`}
                      </span>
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
                      className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1 font-mono text-label font-medium text-primary-foreground"
                    >
                      <span>{t`Code: ${job.deviceCode}`}</span>
                      <Copy className="size-3" />
                      {copiedCode ? <span>{t`Copied`}</span> : null}
                    </button>
                  ) : null}
                </div>

                {job.status === "running" && job.awaitingInput ? (
                  <form
                    data-testid="loom-cli-auth-code-form"
                    className="flex flex-col gap-2 border-t border-border/50 pt-2.5"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void handleSubmitAuthCode();
                    }}
                  >
                    <label className="text-label text-muted-foreground" htmlFor="cli-auth-code">
                      {t`2. Paste the authorization code shown after signing in`}
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        id="cli-auth-code"
                        type="text"
                        value={authCodeInput}
                        onChange={(event) => setAuthCodeInput(event.target.value)}
                        placeholder={t`Paste authorization code (e.g. 4/0Abc…) or callback URL`}
                        disabled={submittingInput}
                        data-testid="loom-cli-auth-code-input"
                        className="h-9 min-w-[220px] flex-1 rounded-lg border border-input bg-background px-3 font-mono text-label text-foreground outline-none focus:border-ring focus:ring-3 focus:ring-ring/30"
                      />
                      <Button
                        type="submit"
                        size="sm"
                        disabled={submittingInput || !authCodeInput.trim()}
                        data-testid="loom-cli-auth-code-submit"
                        className="rounded-full px-4"
                      >
                        {submittingInput ? <Spinner className="size-3.5" /> : null}
                        <span>{t`Complete sign-in`}</span>
                      </Button>
                    </div>
                  </form>
                ) : null}
              </div>
            ) : null}

            {job.error ? <p className="mt-2 text-label text-destructive">{job.error}</p> : null}

            {job.logs.length > 0 ? (
              <pre className="rk-scroll mt-2 max-h-40 overflow-auto rounded-lg bg-background/80 p-2.5 font-mono text-caption leading-relaxed text-muted-foreground">
                {job.logs.join("\n")}
              </pre>
            ) : null}
          </div>
        ) : null}

        {(() => {
          const isUsable =
            provider.installed && (provider.loggedIn || provider.authOptional === true);
          return (
            <div className="mt-4 flex items-center justify-between gap-3 border-t border-border/50 pt-3.5">
              <div className="min-w-0">
                <div className="text-body-sm font-medium text-foreground">
                  {t`Include in chat model list`}
                </div>
                <p className="mt-0.5 text-label text-muted-foreground">
                  {!provider.runtimeSupported
                    ? t`This CLI is currently managed in the local tools panel only and cannot be selected in chat pickers.`
                    : !isUsable
                      ? t`Install and sign in locally to toggle whether this CLI appears in the chat model list.`
                      : provider.enabled
                        ? t`Enabled: available in the primary and session model pickers.`
                        : t`Disabled: stays installed and ready locally, but hidden from model pickers.`}
                </p>
              </div>
              <Switch
                checked={isUsable && provider.enabled}
                disabled={togglingEnabled || !provider.runtimeSupported || !isUsable}
                aria-label={t`Include in chat model list`}
                data-testid="loom-cli-detail-enable-switch"
                onCheckedChange={(checked) => {
                  setTogglingEnabled(true);
                  setError(null);
                  void loomCliProvidersApi
                    .saveConfig(provider.id, { enabled: checked })
                    .then((updated) => {
                      applyProviderState(updated);
                      toast.success(
                        checked
                          ? t`Added CLI to chat model list`
                          : t`Removed CLI from chat model list`,
                      );
                      onChanged?.();
                    })
                    .catch((err) => {
                      setError(
                        err instanceof Error ? err.message : t`Failed to update CLI enabled state`,
                      );
                    })
                    .finally(() => setTogglingEnabled(false));
                }}
              />
            </div>
          );
        })()}

        <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-border/50 pt-3 text-label text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Terminal className="size-3" />
            {t`Install:`}{" "}
            <code className="font-mono text-foreground">{provider.installCommand}</code>
          </span>
          <span className="inline-flex items-center gap-1">
            {t`Login:`} <code className="font-mono text-foreground">{provider.loginCommand}</code>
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
            <span>{t`Runtime Advanced Settings`}</span>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {provider.supportsPromptCache ? (
              <div className="flex flex-col gap-1">
                <span className="text-label text-muted-foreground">
                  {t`Prompt cache retention`}
                </span>
                <OptionSelect
                  aria-label={t`Prompt cache retention`}
                  value={promptCacheTtl}
                  options={[
                    { value: "default", label: t`Default (CLI policy)` },
                    { value: "5m", label: t`5 minutes (5m)` },
                    { value: "1h", label: t`1 hour (1h)` },
                  ]}
                  onValueChange={(next) => setPromptCacheTtl(next as LoomCliPromptCacheTtl)}
                />
              </div>
            ) : null}
            {provider.supportsCompactWindow ? (
              <label className="flex flex-col gap-1">
                <span className="text-label text-muted-foreground">
                  {t`Auto-compaction threshold (Tokens)`}
                </span>
                <input
                  type="number"
                  min={16000}
                  max={1000000}
                  step={1000}
                  value={compactTokensText}
                  onChange={(e) => setCompactTokensText(e.target.value)}
                  placeholder={t`Leave blank for CLI default window`}
                  className="h-9 rounded-lg border border-input bg-background px-3 text-body-sm text-foreground outline-none focus:border-ring focus:ring-3 focus:ring-ring/30"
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
              {savingAdvanced ? t`Saving…` : t`Save advanced settings`}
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
              {t`Custom Environment Variables (Encrypted)`}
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
            <span>{t`Add variable`}</span>
          </Button>
        </div>

        {envRows.length === 0 ? (
          <p className="text-label text-muted-foreground">
            {t`Configure proxy gateways or custom keys (e.g. ANTHROPIC_BASE_URL / ANTHROPIC_AUTH_TOKEN). Sensitive values are stored encrypted and never echoed in plaintext.`}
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
                  className="h-9 min-w-[160px] flex-1 rounded-lg border border-input bg-background px-3 font-mono text-body-sm text-foreground outline-none focus:border-ring focus:ring-3 focus:ring-ring/30"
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
                    row.sensitive && row.stored
                      ? t`Encrypted & saved (leave blank to keep)`
                      : t`Enter value`
                  }
                  className="h-9 min-w-[200px] flex-[1.5] rounded-lg border border-input bg-background px-3 text-body-sm text-foreground outline-none focus:border-ring focus:ring-3 focus:ring-ring/30"
                />
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-label text-muted-foreground">
                  <Checkbox
                    checked={row.sensitive}
                    onCheckedChange={(checked) =>
                      setEnvRows((prev) =>
                        prev.map((item) =>
                          item.id === row.id ? { ...item, sensitive: Boolean(checked) } : item,
                        ),
                      )
                    }
                  />
                  <span>{t`Sensitive`}</span>
                </label>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t`Delete variable`}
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
            {savingEnv ? t`Saving…` : t`Save environment variables`}
          </Button>
        </div>
      </section>
      {confirmDialog}
    </div>
  );
}
