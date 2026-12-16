import { formatCleanModelLabel } from "@designpod/canvas-components";
import type {
  LoomCliProviderId,
  LoomMediaConfigSaveInput,
  LoomMediaConfigSnapshot,
  LoomMediaModelSpec,
  LoomMediaModelsResult,
  LoomMediaProviderId,
  LoomMediaProviderSpec,
  LoomMediaTestResult,
} from "@designpod/canvas-contracts/ipc";
import {
  getCustomMediaProviderModality,
  isCustomMediaProviderId,
  isDynamicCustomMediaProviderId,
} from "@designpod/canvas-contracts/ipc";
import { Button, FailureStateCard, humanizeUiError, Spinner, toast } from "@designpod/ui-web";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Check, ExternalLink, RefreshCw, Terminal, Trash2, Zap } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useConfirm } from "../../components/ConfirmDialog";
import { ProviderBrandIcon } from "../../components/models/ProviderBrandIcon";
import { SettingsPageHeader } from "../../components/settings/SettingsPageHeader";
import { loomMediaApi } from "../../lib/loom/loom-api-client";
import type { MediaProviderStatusInfo } from "../../lib/loom/media-model-options";
import { resolveMediaProviderStatus } from "../../lib/loom/media-model-options";

export type { MediaProviderStatusInfo };
export { resolveMediaProviderStatus };

const CAPABILITY_LABELS: Record<string, ReturnType<typeof msg>> = {
  t2i: msg`Text to Image`,
  i2i: msg`Image to Image`,
  cutout: msg`Transparent Cutout`,
  t2v: msg`Text to Video`,
  i2v: msg`Image to Video`,
  firstlast: msg`Start & End Frame`,
  omni: msg`Omni Reference`,
  audio: msg`With Audio`,
  t2m: msg`Text to Music`,
  vocal: msg`Vocals`,
  instrumental: msg`Instrumental`,
  sfx: msg`Sound Effects`,
};

function formatModelCapabilityBadges(
  model: LoomMediaModelSpec,
  translate: (descriptor: ReturnType<typeof msg>) => string,
): string[] {
  const out: string[] = [];
  const push = (label: string) => {
    if (label && !out.includes(label)) out.push(label);
  };
  for (const cap of model.caps) {
    const msgDesc = CAPABILITY_LABELS[cap];
    push(msgDesc ? translate(msgDesc) : cap);
  }
  if (model.imageCapabilities?.imageEdit) push(translate(CAPABILITY_LABELS.i2i!));
  if (model.imageCapabilities?.transparentBackground) push(translate(CAPABILITY_LABELS.cutout!));
  return out;
}

export function LoomMediaProviderDetailPage({
  providerId,
  hideHeader = false,
  onOpenCliProvider,
  onLabelChange,
  onBack,
}: {
  providerId: LoomMediaProviderId;
  hideHeader?: boolean;
  onOpenCliProvider?: (providerId: LoomCliProviderId) => void;
  onLabelChange?: (label: string) => void;
  onBack: () => void;
}) {
  const { t, i18n } = useLingui();
  const [models, setModels] = useState<LoomMediaModelsResult | null>(null);
  const [config, setConfig] = useState<LoomMediaConfigSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const { confirm, dialog: confirmDialog } = useConfirm();
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<LoomMediaTestResult | null>(null);
  const [labelDraft, setLabelDraft] = useState("");
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [secretKeyDraft, setSecretKeyDraft] = useState("");
  const [baseUrlDraft, setBaseUrlDraft] = useState("");
  const [customModelDraft, setCustomModelDraft] = useState("");

  const isCustomProvider = isCustomMediaProviderId(providerId);
  const isDynamicCustom = isDynamicCustomMediaProviderId(providerId);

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
        setLabelDraft(view?.label ?? "");
        setBaseUrlDraft(view?.baseUrl ?? spec?.defaultBaseUrl ?? "");
        setCustomModelDraft(view?.model ?? "");
      } catch (err) {
        setError(err instanceof Error ? err.message : t`Failed to load media provider details`);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [providerId, t],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  const spec = useMemo<LoomMediaProviderSpec | null>(() => {
    const existing = models?.providers.find((item) => item.id === providerId);
    if (existing) {
      const savedLabel = config?.providers[providerId]?.label?.trim();
      return savedLabel ? { ...existing, label: savedLabel } : existing;
    }
    const modality = getCustomMediaProviderModality(providerId);
    if (!modality) return null;
    const baseId = `custom-${modality}` as LoomMediaProviderId;
    const baseSpec = models?.providers.find((item) => item.id === baseId);
    const defaultLabel =
      modality === "video"
        ? t`Custom Video API`
        : modality === "music"
          ? t`Custom Music API`
          : t`Custom Image API`;
    const defaultHint =
      modality === "video"
        ? t`OpenAI /v1/videos or compatible video relay API`
        : modality === "music"
          ? t`Compatible /v1/audio/generations or custom music relay API`
          : t`OpenAI-compatible /v1/images/generations & /edits API`;
    return {
      ...(baseSpec ?? {
        transport: "api" as const,
        integrated: true,
        capabilities: [modality],
        authMode: "api_key" as const,
        credentialsRequired: false,
        supportsCustomModel: true,
        customModelPlaceholder:
          modality === "video" ? "sora-2" : modality === "music" ? "music-2.0" : "my-image-model",
      }),
      id: providerId,
      label: labelDraft.trim() || config?.providers[providerId]?.label?.trim() || defaultLabel,
      hint: baseSpec?.hint ?? defaultHint,
    };
  }, [models, config, providerId, labelDraft, t]);

  useEffect(() => {
    if (spec?.label) {
      onLabelChange?.(spec.label);
    }
  }, [spec?.label, onLabelChange]);

  const imageModels = useMemo(
    () => (models?.image ?? []).filter((m) => m.provider === providerId),
    [models, providerId],
  );

  const videoModels = useMemo(
    () => (models?.video ?? []).filter((m) => m.provider === providerId),
    [models, providerId],
  );

  const musicModels = useMemo(
    () => (models?.music ?? []).filter((m) => m.provider === providerId),
    [models, providerId],
  );

  const savePatch = async (
    patch: LoomMediaConfigSaveInput,
    message: string,
    options?: { readonly navigateBack?: boolean },
  ): Promise<boolean> => {
    setSaving(true);
    setError(null);
    try {
      const updated = await loomMediaApi.saveConfig(patch);
      setConfig(updated);
      try {
        const freshModels = await loomMediaApi.getModels();
        setModels(freshModels);
      } catch {
        // Non-fatal: keep existing catalog if refresh fails.
      }
      toast.success(message);
      if (options?.navigateBack) {
        onBack();
      }
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : t`Failed to save configuration`);
      return false;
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
        ...(spec.transport === "api" && spec.authMode === "ak_sk" && secretKeyDraft.trim()
          ? { secretKey: secretKeyDraft.trim() }
          : {}),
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
        message: err instanceof Error ? err.message : t`Connection test failed`,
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
            <SettingsPageHeader title={t`Creative Engine`} onBack={onBack} />
          </div>
        ) : null}
        <div className="flex items-center gap-2 py-8 text-body-sm text-muted-foreground">
          <Spinner className="size-4" />
          <span>{t`Loading engine status and model capabilities…`}</span>
        </div>
      </div>
    );
  }

  if (!spec || !config) {
    return (
      <div data-testid="loom-media-provider-detail">
        {!hideHeader ? (
          <div className="mb-6">
            <SettingsPageHeader title={t`Creative Engine`} onBack={onBack} />
          </div>
        ) : null}
        <p role="alert" className="text-body-sm text-destructive">
          {error || t`Creative engine not found: ${providerId}`}
        </p>
      </div>
    );
  }

  const view = config.providers[spec.id];
  const status = resolveMediaProviderStatus(spec, config);
  const aspects = models?.aspects ?? [];
  const resolutions = models?.resolutions ?? [];
  const videoLengthsSec = models?.videoLengthsSec ?? [];
  const musicLengthsSec = models?.musicLengthsSec ?? [];
  const isAkSk = spec.authMode === "ak_sk";
  const allProviderModels: Array<{ kind: "image" | "video" | "music"; model: LoomMediaModelSpec }> =
    [
      ...imageModels.map((model) => ({ kind: "image" as const, model })),
      ...videoModels.map((model) => ({ kind: "video" as const, model })),
      ...musicModels.map((model) => ({ kind: "music" as const, model })),
    ];

  return (
    <div data-testid="loom-media-provider-detail">
      {!hideHeader ? (
        <div className="mb-6">
          <SettingsPageHeader
            title={spec.label}
            subtitle={
              spec.transport === "cli"
                ? t`Local CLI engine · No API key needed`
                : t`Cloud API engine`
            }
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

      {/* 1. Connection & Diagnostics Card */}
      <section className="rounded-2xl border border-border/60 bg-card/95 p-4 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:bg-card dark:shadow-none">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <ProviderBrandIcon
                providerId={spec.id}
                name={spec.label}
                kind={spec.transport === "cli" ? "cli" : "media"}
              />
              <span className="shrink-0 whitespace-nowrap text-body-sm font-semibold text-foreground">
                {t`Connection & Diagnostics`}
              </span>
              {status.ready ? (
                <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/60 bg-muted/60 px-2.5 py-0.5 font-mono text-label text-foreground">
                  <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" />
                  <span className="truncate">{status.statusLabel}</span>
                </span>
              ) : (
                <span className="shrink-0 whitespace-nowrap rounded-full bg-muted px-2.5 py-0.5 text-label text-muted-foreground">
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
                <span>{t`Recheck`}</span>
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
              <span>{testing ? t`Testing…` : t`Test connection`}</span>
            </Button>
          </div>
        </div>

        {testResult ? (
          testResult.ok ? (
            <div
              role="status"
              data-testid="loom-media-test-result"
              className="mt-3 flex items-start gap-2 rounded-xl bg-emerald-500/10 px-3 py-2 text-body-sm text-emerald-700 dark:text-emerald-400"
            >
              <Check className="mt-0.5 size-4 shrink-0" />
              <span className="min-w-0 flex-1 break-words">
                {testResult.message}
                {typeof testResult.latencyMs === "number" ? ` (${testResult.latencyMs}ms)` : ""}
              </span>
            </div>
          ) : (
            <FailureStateCard
              variant="bar"
              testId="loom-media-test-result"
              className="mt-3"
              error={testResult.message}
              reason={`${humanizeUiError(testResult.message)}${typeof testResult.latencyMs === "number" ? ` (${testResult.latencyMs}ms)` : ""}`}
            />
          )
        ) : null}
      </section>

      {/* 2. Configuration or CLI Setup Guide */}
      {spec.transport === "api" ? (
        <section className="mt-5 rounded-2xl border border-border/60 bg-card/95 p-4 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:bg-card dark:shadow-none">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h4 className="text-body-sm font-semibold text-foreground">
              {t`API Credentials & Endpoint`}
            </h4>
            {spec.docsUrl ? (
              <a
                href={spec.docsUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-label text-muted-foreground hover:text-foreground"
              >
                <span>{t`Get key`}</span>
                <ExternalLink className="size-3" />
              </a>
            ) : null}
          </div>
          <div className="flex flex-col gap-3">
            {isCustomProvider ? (
              <label className="flex flex-col gap-1">
                <span className="text-label text-muted-foreground">{t`Custom name`}</span>
                <input
                  type="text"
                  data-testid="loom-media-label-input"
                  value={labelDraft}
                  onChange={(e) => setLabelDraft(e.target.value)}
                  placeholder={t`e.g. Company Gateway / Local ComfyUI`}
                  className="h-9 rounded-lg border border-input bg-background px-3 text-body-sm text-foreground outline-none focus:border-ring focus:ring-3 focus:ring-ring/30"
                />
              </label>
            ) : null}

            <label className="flex flex-col gap-1">
              <span className="text-label text-muted-foreground">
                {isAkSk ? "Access Key" : isCustomProvider ? t`API Key (optional)` : "API Key"}
              </span>
              <input
                type="password"
                value={apiKeyDraft}
                onChange={(e) => setApiKeyDraft(e.target.value)}
                placeholder={
                  view?.maskedKey
                    ? t`Saved (${view.maskedKey}) — enter a new key to replace`
                    : isAkSk
                      ? t`Enter ${spec.label} Access Key`
                      : t`Enter ${spec.label} API Key`
                }
                className="h-9 rounded-lg border border-input bg-background px-3 text-body-sm text-foreground outline-none focus:border-ring focus:ring-3 focus:ring-ring/30"
              />
            </label>

            {isAkSk ? (
              <label className="flex flex-col gap-1">
                <span className="text-label text-muted-foreground">Secret Key</span>
                <input
                  type="password"
                  data-testid="loom-media-secret-key-input"
                  value={secretKeyDraft}
                  onChange={(e) => setSecretKeyDraft(e.target.value)}
                  placeholder={
                    view?.maskedSecretKey
                      ? t`Saved (${view.maskedSecretKey}) — enter a new key to replace`
                      : t`Enter ${spec.label} Secret Key`
                  }
                  className="h-9 rounded-lg border border-input bg-background px-3 text-body-sm text-foreground outline-none focus:border-ring focus:ring-3 focus:ring-ring/30"
                />
              </label>
            ) : null}

            <label className="flex flex-col gap-1">
              <span className="text-label text-muted-foreground">
                {isCustomProvider ? t`Base URL` : t`Base URL (optional)`}
              </span>
              <input
                type="text"
                value={baseUrlDraft}
                onChange={(e) => setBaseUrlDraft(e.target.value)}
                placeholder={spec.defaultBaseUrl ?? "https://..."}
                className="h-9 rounded-lg border border-input bg-background px-3 text-body-sm text-foreground outline-none focus:border-ring focus:ring-3 focus:ring-ring/30"
              />
            </label>

            {spec.supportsCustomModel ? (
              <label className="flex flex-col gap-1">
                <span className="text-label text-muted-foreground">{t`Custom model ID`}</span>
                <input
                  type="text"
                  value={customModelDraft}
                  onChange={(e) => setCustomModelDraft(e.target.value)}
                  placeholder={spec.customModelPlaceholder ?? t`e.g. gpt-image-1`}
                  className="h-9 rounded-lg border border-input bg-background px-3 text-body-sm text-foreground outline-none focus:border-ring focus:ring-3 focus:ring-ring/30"
                />
              </label>
            ) : null}

            <div className="mt-1 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {isDynamicCustom && view ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    data-testid="loom-media-delete-button"
                    disabled={saving}
                    onClick={async () => {
                      const ok = await confirm({
                        title: t`Delete ${spec.label}?`,
                        description: t`This custom API and its saved credentials will be removed from settings, canvas cards, and workflows.`,
                        confirmLabel: t`Delete custom API`,
                      });
                      if (!ok) return;
                      void savePatch(
                        {
                          providers: {
                            [spec.id]: { delete: true },
                          },
                        },
                        t`Deleted ${spec.label}`,
                        { navigateBack: true },
                      );
                    }}
                    className="gap-1.5 text-destructive hover:text-destructive"
                  >
                    <Trash2 className="size-3.5" />
                    <span>{t`Delete custom API`}</span>
                  </Button>
                ) : null}
                {!isDynamicCustom &&
                (view?.configured || view?.maskedKey || view?.maskedSecretKey) ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={saving}
                    onClick={async () => {
                      const ok = await confirm({
                        title: t`Clear ${spec.label} key?`,
                        description: t`Once cleared, image, video, and music capabilities for this provider will stop working until you enter a new key.`,
                        confirmLabel: t`Clear key`,
                      });
                      if (!ok) return;
                      void savePatch(
                        {
                          providers: {
                            [spec.id]: {
                              clearKey: true,
                              ...(isAkSk ? { clearSecretKey: true } : {}),
                            },
                          },
                        },
                        t`Cleared ${spec.label} key`,
                      );
                    }}
                    className="gap-1.5 text-destructive hover:text-destructive"
                  >
                    <Trash2 className="size-3.5" />
                    <span>{t`Clear key`}</span>
                  </Button>
                ) : null}
              </div>
              <Button
                type="button"
                size="sm"
                disabled={saving}
                onClick={() => {
                  if (isDynamicCustom && (!baseUrlDraft.trim() || !customModelDraft.trim())) {
                    setError(t`Please enter both Base URL and custom model ID before saving.`);
                    return;
                  }
                  const patch: LoomMediaConfigSaveInput = {
                    providers: {
                      [spec.id]: {
                        ...(isCustomProvider ? { label: labelDraft.trim() || null } : {}),
                        ...(apiKeyDraft.trim() ? { apiKey: apiKeyDraft.trim() } : {}),
                        ...(isAkSk && secretKeyDraft.trim()
                          ? { secretKey: secretKeyDraft.trim() }
                          : {}),
                        baseUrl: baseUrlDraft.trim() || null,
                        ...(spec.supportsCustomModel
                          ? { model: customModelDraft.trim() || null }
                          : {}),
                      },
                    },
                  };
                  void savePatch(
                    patch,
                    t`Saved ${labelDraft.trim() || spec.label} media configuration`,
                  ).then((ok) => {
                    if (ok) {
                      setApiKeyDraft("");
                      setSecretKeyDraft("");
                    }
                  });
                }}
                className="rounded-full px-4"
              >
                {saving ? t`Saving…` : t`Save configuration`}
              </Button>
            </div>
          </div>
        </section>
      ) : (
        <section className="mt-5 rounded-2xl border border-border/60 bg-card/95 p-4 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:bg-card dark:shadow-none">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-body-sm font-semibold text-foreground">
              <Terminal className="size-4 text-muted-foreground" />
              <span>{t`Local CLI Setup Guide`}</span>
            </div>
            {spec.docsUrl ? (
              <a
                href={spec.docsUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-label text-muted-foreground hover:text-foreground"
              >
                <span>{t`Docs`}</span>
                <ExternalLink className="size-3" />
              </a>
            ) : null}
          </div>
          {spec.id === "codex" ? (
            <>
              <ol className="mt-2.5 list-decimal space-y-1.5 ps-4 text-body-sm text-muted-foreground">
                <li>{t`Ensure Codex CLI is installed locally and \`codex --version\` works in your terminal.`}</li>
                <li>
                  {t`If not signed in, run \`codex login\` in your terminal to authorize your subscription for keyless image generation and cutouts.`}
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
                    {t`Manage Codex CLI install & sign-in`}
                  </Button>
                </div>
              ) : null}
            </>
          ) : spec.id === "grok-cli" ? (
            <>
              <ol className="mt-2.5 list-decimal space-y-1.5 ps-4 text-body-sm text-muted-foreground">
                <li>{t`Ensure Grok CLI is installed locally and \`grok --version\` works in your terminal.`}</li>
                <li>
                  {t`Sign in via terminal or set \`XAI_API_KEY\` to use text-to-image, text-to-video, and image-to-video directly.`}
                </li>
                <li>
                  {t`If Grok CLI is not installed locally, go back and configure an API key under xAI Grok, Volcengine Ark, or OpenRouter.`}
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
                    {t`Manage Grok CLI install & sign-in`}
                  </Button>
                </div>
              ) : null}
            </>
          ) : (
            <>
              <ol className="mt-2.5 list-decimal space-y-1.5 ps-4 text-body-sm text-muted-foreground">
                <li>
                  {t`Install locally:`}{" "}
                  <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-caption text-foreground">
                    {spec.cliGuide?.installCommand ?? spec.id}
                  </code>
                </li>
                <li>
                  {t`Sign in with your account (no API key needed):`}{" "}
                  <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-caption text-foreground">
                    {spec.cliGuide?.loginCommand ?? `${spec.cliGuide?.binary ?? spec.id} login`}
                  </code>
                </li>
                {spec.cliGuide?.note ? <li>{spec.cliGuide.note}</li> : null}
              </ol>
              {onOpenCliProvider && spec.cliGuide?.cliProviderId ? (
                <div className="mt-3">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => onOpenCliProvider(spec.cliGuide!.cliProviderId!)}
                    className="rounded-full"
                  >
                    {t`Manage ${spec.label} install & sign-in`}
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
            {t`Supported Models & Capabilities`}
          </h4>
          {(imageModels.length > 0 && (aspects.length > 0 || resolutions.length > 0)) ||
          (videoModels.length > 0 && videoLengthsSec.length > 0) ||
          (musicModels.length > 0 && musicLengthsSec.length > 0) ? (
            <div
              data-testid="loom-media-specs-strip"
              className="mb-3 flex flex-col gap-2 rounded-2xl border border-border/60 bg-card/95 px-4 py-3 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:bg-card dark:shadow-none"
            >
              {imageModels.length > 0 && aspects.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 text-label">
                  <span className="shrink-0 font-medium text-muted-foreground">
                    {t`Aspect ratios`}
                  </span>
                  {aspects.map((aspect) => (
                    <span
                      key={aspect}
                      className="rounded-full bg-muted/60 px-2 py-0.5 font-mono text-caption text-foreground"
                    >
                      {aspect}
                    </span>
                  ))}
                </div>
              ) : null}
              {imageModels.length > 0 && resolutions.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 text-label">
                  <span className="shrink-0 font-medium text-muted-foreground">
                    {t`Image resolutions`}
                  </span>
                  {resolutions.map((res) => (
                    <span
                      key={res}
                      className="rounded-full bg-muted/60 px-2 py-0.5 font-mono text-caption text-foreground"
                    >
                      {res}
                    </span>
                  ))}
                </div>
              ) : null}
              {videoModels.length > 0 && videoLengthsSec.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 text-label">
                  <span className="shrink-0 font-medium text-muted-foreground">
                    {t`Video durations`}
                  </span>
                  {videoLengthsSec.map((sec) => (
                    <span
                      key={sec}
                      className="rounded-full bg-muted/60 px-2 py-0.5 font-mono text-caption text-foreground"
                    >
                      {`${sec}s`}
                    </span>
                  ))}
                </div>
              ) : null}
              {musicModels.length > 0 && musicLengthsSec.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 text-label">
                  <span className="shrink-0 font-medium text-muted-foreground">
                    {t`Music durations`}
                  </span>
                  {musicLengthsSec.map((sec) => (
                    <span
                      key={sec}
                      className="rounded-full bg-muted/60 px-2 py-0.5 font-mono text-caption text-foreground"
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
              const defaultField =
                kind === "image"
                  ? "defaultImageModel"
                  : kind === "video"
                    ? "defaultVideoModel"
                    : "defaultMusicModel";
              const fallbackField =
                kind === "image"
                  ? "fallbackImageModels"
                  : kind === "video"
                    ? "fallbackVideoModels"
                    : "fallbackMusicModels";
              const kindLabel =
                kind === "image" ? t`image` : kind === "video" ? t`video` : t`music`;
              const isDefault =
                kind === "image"
                  ? config.defaultImageModel === model.id
                  : kind === "video"
                    ? config.defaultVideoModel === model.id
                    : config.defaultMusicModel === model.id;
              const currentFallbacks =
                kind === "image"
                  ? (config.fallbackImageModels ?? [])
                  : kind === "video"
                    ? (config.fallbackVideoModels ?? [])
                    : (config.fallbackMusicModels ?? []);
              const fallbackIndex = currentFallbacks.indexOf(model.id);
              const isFallback = fallbackIndex >= 0;
              const caps = formatModelCapabilityBadges(model, (d) => i18n._(d));
              const cleanModelLabel = formatCleanModelLabel(model.label);
              return (
                <li
                  key={`${kind}:${model.id}`}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <ProviderBrandIcon
                        size="sm"
                        providerId={model.provider}
                        modelId={model.id}
                        name={model.label}
                        kind={kind === "image" ? "media" : kind}
                      />
                      <span className="text-body-sm font-semibold text-foreground">
                        {cleanModelLabel}
                      </span>
                      <span className="rounded-full bg-muted px-2 py-0.5 text-caption text-muted-foreground">
                        {kind === "image" ? t`Image` : kind === "video" ? t`Video` : t`Music`}
                      </span>
                      {isFallback ? (
                        <span className="rounded-full border border-border/60 bg-muted/70 px-2 py-0.5 font-mono text-caption text-foreground">
                          {t`Fallback #${fallbackIndex + 1}`}
                        </span>
                      ) : null}
                    </div>
                    {model.hint ? (
                      <p className="mt-0.5 text-label text-muted-foreground">{model.hint}</p>
                    ) : null}
                    {caps.length > 0 ? (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {caps.map((cap) => (
                          <span
                            key={cap}
                            className="rounded-full border border-border/60 bg-muted/40 px-2 py-0.5 text-caption text-muted-foreground"
                          >
                            {cap}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {!isDefault ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        data-testid={`loom-media-detail-fallback-${model.id}`}
                        disabled={saving || (!isFallback && !status.ready)}
                        title={
                          !isFallback && !status.ready
                            ? t`Configure an API key or sign in to the local CLI before adding as fallback`
                            : undefined
                        }
                        onClick={() =>
                          void savePatch(
                            {
                              [fallbackField]: isFallback
                                ? currentFallbacks.filter((id) => id !== model.id)
                                : [...currentFallbacks, model.id],
                            },
                            isFallback
                              ? t`Removed ${model.label} from ${kindLabel} fallbacks`
                              : t`Added ${model.label} to ${kindLabel} fallbacks`,
                          )
                        }
                        className="rounded-full"
                      >
                        {isFallback
                          ? t`Remove fallback`
                          : status.ready
                            ? t`Add fallback`
                            : t`Setup required`}
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="sm"
                      variant={isDefault ? "default" : "secondary"}
                      data-testid={`loom-media-detail-default-${model.id}`}
                      disabled={saving || isDefault || !status.ready}
                      title={
                        !isDefault && !status.ready
                          ? t`Configure an API key or sign in to the local CLI before setting as default`
                          : undefined
                      }
                      onClick={() =>
                        void savePatch(
                          {
                            [defaultField]: model.id,
                            ...(isFallback
                              ? {
                                  [fallbackField]: currentFallbacks.filter((id) => id !== model.id),
                                }
                              : {}),
                          },
                          t`Set ${model.label} as default ${kindLabel} model`,
                        )
                      }
                      className="shrink-0 rounded-full"
                    >
                      {isDefault
                        ? t`Current default`
                        : status.ready
                          ? t`Set as default`
                          : t`Setup required`}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      {confirmDialog}
    </div>
  );
}
