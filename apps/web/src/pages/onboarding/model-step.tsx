import type {
  LoomCliActionKind,
  LoomCliCatalogSnapshot,
  LoomCliJobRecord,
  LoomCliProviderId,
  LoomCliProviderStatus,
} from "@designpod/canvas-contracts/ipc";
import type { ModelCredential, ModelRoleChoice } from "@designpod/contracts";
import { isUnlistedCompatibleModel, pickCatalogModelId } from "@designpod/core";
import {
  Button,
  Disclosure,
  FailureStateCard,
  humanizeUiError,
  InlineFieldError,
  Input,
  ListSearchInput,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
  Spinner,
} from "@designpod/ui-web";
import { t as coreT, msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { ArrowLeft, Copy, Download, ExternalLink, RefreshCw, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FoundModelPicker } from "../../components/models/FoundModelPicker";
import { ModelHeadersEditor } from "../../components/models/ModelHeadersEditor";
import { ProviderBrandIcon } from "../../components/models/ProviderBrandIcon";
import { SubscriptionSignInSteps } from "../../components/models/SubscriptionSignInSteps";
import { loomCliProvidersApi } from "../../lib/loom/loom-api-client";
import { rpc } from "../../lib/query/rpc";
import { errorText } from "../../lib/query/user-error";
import { CompatibleKeyField } from "../model-settings/compatible-key-field";
import { OnboardingSplitCard } from "./OnboardingSplitCard";
import type { OnboardingModel } from "./use-onboarding-model";

const CUSTOM_MODEL_OPTION = "__odb_custom_model__";
type ModelTab = "cli" | "subscription" | "api";

const HIDDEN_CLI_IDS = new Set<LoomCliProviderId>(["gemini-cli", "pi"]);

const FEATURED_CLI_IDS: readonly LoomCliProviderId[] = [
  "claude-code",
  "codex",
  "cursor-agent",
  "antigravity",
  "opencode",
  "kimi",
  "grok",
  "hermes",
  "trae-cli",
  "deepseek-cli",
  "devin",
];

const CLI_DISPLAY_NAME: Partial<Record<LoomCliProviderId, string>> = {
  "claude-code": "Claude Code",
  codex: "Codex CLI",
  "cursor-agent": "Cursor Agent",
  "gemini-cli": "Gemini CLI",
  opencode: "OpenCode CLI",
  antigravity: "Antigravity CLI",
  grok: "Grok CLI",
  kimi: "Kimi CLI",
  hermes: "Hermes CLI",
  "deepseek-cli": "DeepSeek Harness",
  devin: "Devin CLI",
  pi: "Pi Coding Agent",
  "trae-cli": "Trae CLI",
};

function isCliUsable(
  item: Pick<LoomCliProviderStatus, "installed" | "loggedIn" | "authOptional">,
): boolean {
  return item.installed && (item.loggedIn || item.authOptional === true);
}

function isChatCapableCli(
  item: Pick<
    LoomCliProviderStatus,
    "id" | "category" | "runtimeSupported" | "adapterProviderId" | "models"
  >,
): boolean {
  return (
    !HIDDEN_CLI_IDS.has(item.id) &&
    item.category !== "media" &&
    item.runtimeSupported !== false &&
    Boolean(item.adapterProviderId) &&
    item.models.length > 0
  );
}

interface CliJobProgressView {
  readonly percent: number;
  readonly stage: string;
  readonly detail: string;
}

function computeCliJobProgress(job: LoomCliJobRecord, nowMs: number): CliJobProgressView {
  const lastLog = job.logs.length > 0 ? (job.logs[job.logs.length - 1] ?? "") : "";
  const isInstall = job.action === "install" || job.action === "update";

  if (job.status === "succeeded") {
    return {
      percent: 100,
      stage: isInstall ? coreT`Download & install complete` : coreT`Account authorized`,
      detail:
        lastLog ||
        (isInstall
          ? coreT`Local program installed, updating status…`
          : coreT`Signed in, enabling…`),
    };
  }

  const startedMs = Date.parse(job.startedAt);
  const elapsedSec = Number.isFinite(startedMs) ? Math.max(0, (nowMs - startedMs) / 1000) : 0;

  if (!isInstall) {
    if (job.awaitingInput) {
      return {
        percent: 78,
        stage: coreT`Waiting for authorization code…`,
        detail: coreT`Sign in via the link below, then paste the code here`,
      };
    }
    if (job.verificationUrl || job.deviceCode) {
      return {
        percent: 68,
        stage: coreT`Waiting for browser sign-in…`,
        detail:
          lastLog || coreT`Confirm authorization in the opened page; it will connect automatically`,
      };
    }
    const percent = Math.min(56, Math.round(18 + elapsedSec * 5));
    return {
      percent,
      stage: coreT`Starting local CLI sign-in…`,
      detail: lastLog || coreT`Fetching authorization link and verification code…`,
    };
  }

  const joinedLogs = job.logs.join("\n").toLowerCase();
  let stage = coreT`Connecting to package source…`;
  let floor = 12;
  if (
    /(?:added \d+ package|changed \d+ package|installed successfully|done!|linked)/i.test(
      joinedLogs,
    )
  ) {
    stage = coreT`Verifying installation…`;
    floor = 90;
  } else if (/(?:extract|reify|unpack|build|installing|setting up)/i.test(joinedLogs)) {
    stage = coreT`Unpacking and installing local program…`;
    floor = 64;
  } else if (/(?:http|fetch|download|curl|tar|resolving|%|getting)/i.test(joinedLogs)) {
    stage = coreT`Downloading package…`;
    floor = 34;
  } else if (elapsedSec >= 18) {
    stage = coreT`Configuring local CLI tool…`;
    floor = 76;
  } else if (elapsedSec >= 7) {
    stage = coreT`Downloading package and dependencies…`;
    floor = 46;
  } else if (elapsedSec >= 2) {
    stage = coreT`Resolving latest version…`;
    floor = 24;
  }

  // Smoothly advance between milestones so the bar feels responsive without jumping backwards.
  const timedProgress = Math.round(12 + 82 * (1 - Math.exp(-elapsedSec / 14)));
  const percent = Math.min(95, Math.max(floor, timedProgress));

  return {
    percent,
    stage,
    detail: lastLog || coreT`${stage} (installing in background, no manual commands needed)`,
  };
}

const SUBSCRIPTION_CARDS = [
  {
    optionValue: "openai-codex",
    providerId: "openai-codex",
    title: msg`ChatGPT Subscription`,
    subtitle: msg`Authorize Plus / Pro account in browser, no key needed`,
    primary: true,
  },
  {
    optionValue: "anthropic:sign-in",
    providerId: "anthropic",
    title: msg`Claude Subscription`,
    subtitle: msg`Use Claude Pro / Max quota directly`,
    primary: false,
  },
  {
    optionValue: "kimi-coding",
    providerId: "kimi-coding",
    title: msg`Kimi Code Subscription`,
    subtitle: msg`Authorize Kimi Code plan without typing a key`,
    primary: false,
  },
  {
    optionValue: "minimax-cn",
    providerId: "minimax-cn",
    title: msg`MiniMax CN Subscription`,
    subtitle: msg`Authorize MiniMax China Coding plan`,
    primary: false,
  },
  {
    optionValue: "openrouter",
    providerId: "openrouter",
    title: msg`OpenRouter One-Click Auth`,
    subtitle: msg`Connect 400+ models with one account via OAuth`,
    primary: false,
  },
  {
    optionValue: "github-copilot",
    providerId: "github-copilot",
    title: msg`GitHub Copilot`,
    subtitle: msg`Use your GitHub Copilot subscription quota`,
    primary: false,
  },
  {
    optionValue: "xai",
    providerId: "xai",
    title: msg`SuperGrok / X Subscription`,
    subtitle: msg`Authorize SuperGrok or X Premium account`,
    primary: false,
  },
  {
    optionValue: "minimax",
    providerId: "minimax",
    title: msg`MiniMax (Global)`,
    subtitle: msg`Authorize MiniMax Global Coding plan`,
    primary: false,
  },
  {
    optionValue: "meta",
    providerId: "meta",
    title: msg`Meta Muse Subscription`,
    subtitle: msg`Authorize Meta model subscription account`,
    primary: false,
  },
  {
    optionValue: "radius",
    providerId: "radius",
    title: msg`Radius`,
    subtitle: msg`Authorize Radius gateway subscription account`,
    primary: false,
  },
] as const;

export function ModelStep({
  model,
  fieldId,
  onSkip,
  onContinue,
  onBack,
}: {
  model: OnboardingModel;
  fieldId: string;
  onSkip: () => void;
  onContinue: () => void;
  onBack?: () => void;
}) {
  const { t, i18n } = useLingui();
  const [activeTab, setActiveTab] = useState<ModelTab>("cli");
  const [cliSnapshot, setCliSnapshot] = useState<LoomCliCatalogSnapshot | null>(null);
  const [cliLoading, setCliLoading] = useState(true);
  const [cliRefreshing, setCliRefreshing] = useState(false);
  const [cliSearchQuery, setCliSearchQuery] = useState("");
  const [cliError, setCliError] = useState<string | null>(null);
  const [cliNoticeByProvider, setCliNoticeByProvider] = useState<
    Partial<Record<LoomCliProviderId, string>>
  >({});
  const [credentials, setCredentials] = useState<ModelCredential[]>([]);
  const [mainPrimary, setMainPrimary] = useState<ModelRoleChoice | null>(null);
  const [activeJobByProvider, setActiveJobByProvider] = useState<
    Partial<Record<LoomCliProviderId, LoomCliJobRecord>>
  >({});
  const [authCodeByJobId, setAuthCodeByJobId] = useState<Record<string, string>>({});
  const [submittingJobInputId, setSubmittingJobInputId] = useState<string | null>(null);
  const [progressNowMs, setProgressNowMs] = useState(() => Date.now());
  const [savingCliId, setSavingCliId] = useState<LoomCliProviderId | null>(null);
  const [savingSubProvider, setSavingSubProvider] = useState<string | null>(null);
  const [copiedCodeId, setCopiedCodeId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const pollTimerRef = useRef<number | null>(null);

  const loadAccountModelState = useCallback(async () => {
    const [credResult, roleResult] = await Promise.all([
      rpc.models?.credentials?.().catch(() => null) ?? Promise.resolve(null),
      rpc.models?.role?.({ role: "main" }).catch(() => null) ?? Promise.resolve(null),
    ]);
    if (credResult) setCredentials(credResult);
    if (roleResult) {
      setMainPrimary(roleResult.primary ?? roleResult.deploymentPrimary ?? null);
    }
  }, []);

  const loadCliProviders = useCallback(
    async (checkUpdates = false) => {
      setCliError(null);
      if (checkUpdates) {
        setCliRefreshing(true);
      } else {
        setCliLoading((prev) => prev);
      }
      try {
        const snapshot = await loomCliProvidersApi.list(checkUpdates);
        setCliSnapshot(snapshot);
        const running: Partial<Record<LoomCliProviderId, LoomCliJobRecord>> = {};
        for (const job of snapshot.activeJobs) {
          if (job.status === "running") running[job.providerId] = job;
        }
        if (Object.keys(running).length > 0) {
          setActiveJobByProvider((prev) => ({ ...prev, ...running }));
        }
        return snapshot;
      } catch (err) {
        setCliError(errorText(err, t`Could not read local CLI status. Click Rescan to retry.`));
        return null;
      } finally {
        setCliLoading(false);
        setCliRefreshing(false);
      }
    },
    [t],
  );

  useEffect(() => {
    void Promise.all([loadCliProviders(false), loadAccountModelState()]);
  }, [loadAccountModelState, loadCliProviders]);

  const applyCliAsMainModel = useCallback(
    async (
      provider: Pick<LoomCliProviderStatus, "id" | "enabled" | "adapterProviderId" | "models">,
    ) => {
      setSavingCliId(provider.id);
      setCliError(null);
      try {
        const updated = provider.enabled
          ? null
          : await loomCliProvidersApi.saveConfig(provider.id, { enabled: true });
        const adapterProvider = updated?.adapterProviderId ?? provider.adapterProviderId;
        const firstModel = updated?.models[0] ?? provider.models[0];
        if (!adapterProvider || !firstModel?.id) {
          setCliError(
            t`This local CLI cannot be used as the primary chat model yet. Please pick another CLI or use a subscription.`,
          );
          return;
        }
        if (rpc.models?.setRole) {
          const nextRole = await rpc.models.setRole({
            role: "main",
            primary: {
              provider: adapterProvider,
              modelId: firstModel.id,
            },
          });
          setMainPrimary(
            nextRole.primary ??
              nextRole.deploymentPrimary ?? {
                provider: adapterProvider,
                modelId: firstModel.id,
              },
          );
        }
        setCliNoticeByProvider((prev) => ({
          ...prev,
          [provider.id]: t`Set as default chat model`,
        }));
        await Promise.all([loadCliProviders(false), loadAccountModelState()]);
      } catch (err) {
        setCliError(errorText(err, t`Failed to configure local CLI model`));
      } finally {
        setSavingCliId(null);
      }
    },
    [loadAccountModelState, loadCliProviders, t],
  );

  const hasRunningCliJob = useMemo(
    () => Object.values(activeJobByProvider).some((job) => job?.status === "running"),
    [activeJobByProvider],
  );

  // Tick smoothly every 500ms while any CLI install/login job is running so progress bars stay fluid.
  useEffect(() => {
    if (!hasRunningCliJob) return;
    setProgressNowMs(Date.now());
    const tick = window.setInterval(() => setProgressNowMs(Date.now()), 500);
    return () => window.clearInterval(tick);
  }, [hasRunningCliJob]);

  useEffect(() => {
    const runningJobs = Object.values(activeJobByProvider).filter((job): job is LoomCliJobRecord =>
      Boolean(job && job.status === "running"),
    );
    if (runningJobs.length === 0) return;

    pollTimerRef.current = window.setInterval(() => {
      void Promise.all(
        runningJobs.map(async (job) => {
          try {
            const latest = await loomCliProvidersApi.getJob(job.jobId);
            setActiveJobByProvider((prev) => ({ ...prev, [job.providerId]: latest }));
            if (latest.status !== "running") {
              if (latest.status === "failed" && latest.error) {
                setCliError(latest.error);
              }
              const refreshed = await loadCliProviders(false);
              if (latest.status === "succeeded" && refreshed) {
                const target = refreshed.providers.find((item) => item.id === latest.providerId);
                if (target && isCliUsable(target) && isChatCapableCli(target)) {
                  await applyCliAsMainModel(target);
                } else if (
                  target?.installed &&
                  !isCliUsable(target) &&
                  latest.action === "install"
                ) {
                  setCliNoticeByProvider((prev) => ({
                    ...prev,
                    [target.id]: t`Installed. Click Sign in to enable automatically.`,
                  }));
                } else if (target?.installed && latest.action === "install") {
                  setCliNoticeByProvider((prev) => ({
                    ...prev,
                    [target.id]: t`Download & install complete`,
                  }));
                }
              }
            }
          } catch {
            // Keep silent during transient poll failure.
          }
        }),
      );
    }, 1000);

    return () => {
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [activeJobByProvider, applyCliAsMainModel, loadCliProviders]);

  const activeCliAdapterId = useMemo(() => {
    if (mainPrimary?.credentialId?.startsWith("cli:")) {
      return mainPrimary.credentialId.slice(4);
    }
    const providers = cliSnapshot?.providers ?? [];
    if (
      mainPrimary?.provider &&
      providers.some((item) => item.adapterProviderId === mainPrimary.provider)
    ) {
      return mainPrimary.provider;
    }
    return null;
  }, [cliSnapshot?.providers, mainPrimary]);

  const cliList = useMemo(() => {
    const source = (cliSnapshot?.providers ?? []).filter((item) => isChatCapableCli(item));
    const needle = cliSearchQuery.trim().toLowerCase();
    const featuredRank = (id: LoomCliProviderId) => {
      const idx = FEATURED_CLI_IDS.indexOf(id);
      return idx === -1 ? 99 : idx;
    };

    const matched = needle
      ? source.filter((item) => {
          const display = CLI_DISPLAY_NAME[item.id] ?? "";
          const modelText = item.models.map((entry) => `${entry.id} ${entry.label}`).join(" ");
          return `${item.name} ${display} ${item.id} ${item.binary} ${item.description} ${item.authSummary} ${modelText}`
            .toLowerCase()
            .includes(needle);
        })
      : source;

    return [...matched].sort((a, b) => {
      const aSelected = Number(
        Boolean(activeCliAdapterId && a.adapterProviderId === activeCliAdapterId),
      );
      const bSelected = Number(
        Boolean(activeCliAdapterId && b.adapterProviderId === activeCliAdapterId),
      );
      if (aSelected !== bSelected) return bSelected - aSelected;

      const aRunning = Number(activeJobByProvider[a.id]?.status === "running");
      const bRunning = Number(activeJobByProvider[b.id]?.status === "running");
      if (aRunning !== bRunning) return bRunning - aRunning;

      const aReady = Number(isCliUsable(a) && isChatCapableCli(a));
      const bReady = Number(isCliUsable(b) && isChatCapableCli(b));
      if (aReady !== bReady) return bReady - aReady;

      const aNeedsLogin = Number(a.installed && !isCliUsable(a) && isChatCapableCli(a));
      const bNeedsLogin = Number(b.installed && !isCliUsable(b) && isChatCapableCli(b));
      if (aNeedsLogin !== bNeedsLogin) return bNeedsLogin - aNeedsLogin;

      const aDirectInstall = Number(
        !a.installed && a.managedInstallSupported && isChatCapableCli(a),
      );
      const bDirectInstall = Number(
        !b.installed && b.managedInstallSupported && isChatCapableCli(b),
      );
      if (aDirectInstall !== bDirectInstall) return bDirectInstall - aDirectInstall;

      return featuredRank(a.id) - featuredRank(b.id);
    });
  }, [activeCliAdapterId, activeJobByProvider, cliSearchQuery, cliSnapshot?.providers]);

  const readyCliCount = useMemo(
    () =>
      (cliSnapshot?.providers ?? []).filter((item) => isCliUsable(item) && isChatCapableCli(item))
        .length,
    [cliSnapshot?.providers],
  );

  const connectedSubCredentials = useMemo(() => {
    const map = new Map<string, ModelCredential>();
    for (const cred of credentials) {
      if (cred.id.startsWith("cli:") || cred.disabled || cred.reconnectRequired) continue;
      if (cred.provider === "openai-codex") {
        map.set("openai-codex", cred);
      } else if (cred.provider === "anthropic" && cred.authKind === "oauth") {
        map.set("anthropic", cred);
      }
    }
    return map;
  }, [credentials]);

  const connectedApiCredentials = useMemo(
    () =>
      credentials.filter(
        (cred) =>
          !cred.id.startsWith("cli:") &&
          !cred.disabled &&
          cred.provider !== "openai-codex" &&
          cred.authKind !== "oauth",
      ),
    [credentials],
  );

  const ensureApiProviderSelected = useCallback(() => {
    if (model.apiProviderItems.length === 0) return;
    const currentIsApi =
      Boolean(model.providerValue) &&
      model.apiProviderItems.some((item) => item.value === model.providerValue);
    if (!currentIsApi) {
      const preferred =
        model.apiProviderItems.find((item) => item.value === "openai") ??
        model.apiProviderItems.find((item) => item.value === "anthropic:key") ??
        model.apiProviderItems[0];
      if (preferred) model.chooseProvider(preferred.value);
    }
  }, [model]);

  useEffect(() => {
    if (activeTab === "api") {
      ensureApiProviderSelected();
    }
  }, [activeTab, ensureApiProviderSelected]);

  const handleTabChange = (nextTab: ModelTab) => {
    setActiveTab(nextTab);
    model.setError(null);
    if (nextTab === "api") {
      ensureApiProviderSelected();
    }
  };

  const handleCliAction = useCallback(
    async (providerId: LoomCliProviderId, action: LoomCliActionKind) => {
      setCliError(null);
      setCliNoticeByProvider((prev) => {
        if (!prev[providerId]) return prev;
        const next = { ...prev };
        delete next[providerId];
        return next;
      });
      try {
        const job = await loomCliProvidersApi.startAction(providerId, action);
        setProgressNowMs(Date.now());
        setActiveJobByProvider((prev) => ({ ...prev, [providerId]: job }));
        if (job.status === "succeeded") {
          const refreshed = await loadCliProviders(false);
          const target = refreshed?.providers.find((item) => item.id === providerId);
          if (target && isCliUsable(target) && isChatCapableCli(target)) {
            await applyCliAsMainModel(target);
          } else if (target?.installed && !isCliUsable(target) && action === "install") {
            setCliNoticeByProvider((prev) => ({
              ...prev,
              [target.id]: t`Installed. Click Sign in to enable automatically.`,
            }));
          }
        }
      } catch (err) {
        setCliError(
          errorText(
            err,
            action === "install"
              ? t`Failed to start download & install`
              : t`Failed to start local CLI sign-in`,
          ),
        );
      }
    },
    [applyCliAsMainModel, loadCliProviders, t],
  );

  const handleCancelCliJob = useCallback(async (job: LoomCliJobRecord) => {
    try {
      const cancelled = await loomCliProvidersApi.cancelJob(job.jobId);
      setActiveJobByProvider((prev) => ({ ...prev, [job.providerId]: cancelled }));
    } catch {
      // Ignore cancel error if job already exited.
    }
  }, []);

  const handleUseConnectedSub = useCallback(
    async (cred: ModelCredential) => {
      if (!rpc.models?.setRole) return;
      const targetModelId = cred.modelId || pickCatalogModelId(model.catalog, cred.provider);
      if (!targetModelId) return;
      setSavingSubProvider(cred.provider);
      model.setError(null);
      try {
        const nextRole = await rpc.models.setRole({
          role: "main",
          primary: {
            provider: cred.provider,
            modelId: targetModelId,
            credentialId: cred.id,
          },
        });
        setMainPrimary(nextRole.primary ?? nextRole.deploymentPrimary ?? null);
      } catch (err) {
        model.setError(errorText(err, t`Failed to switch subscription model`));
      } finally {
        setSavingSubProvider(null);
      }
    },
    [model, t],
  );

  const handlePrimaryContinue = async () => {
    if (submitting) return;
    if (model.oauthPending) {
      model.cancelOAuthAttempt("replaced");
    }
    if (activeTab === "api") {
      const attemptedApiInput = Boolean(
        model.apiKey.trim() || (model.isOpenAiCompatible && model.baseUrl.trim()),
      );
      if (attemptedApiInput) {
        if (!model.canSaveModel) {
          model.setError(
            t`Please complete provider, default model, and API key before saving, or clear inputs to skip.`,
          );
          return;
        }
        setSubmitting(true);
        try {
          await model.saveModel();
        } finally {
          setSubmitting(false);
        }
        return;
      }
    }
    onContinue();
  };

  return (
    <OnboardingSplitCard artwork="engine" surface="onboarding">
      {/* Top Bar */}
      <div className="flex shrink-0 items-center justify-between">
        <span className="text-label leading-[16px] font-medium text-muted-foreground">
          {t`Step 2 of 3`}
        </span>
        <button
          type="button"
          onClick={() => {
            if (model.oauthPending) model.cancelOAuthAttempt("replaced");
            onSkip();
          }}
          className="h-8 rounded-full px-3.5 text-label leading-[16px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        >
          {t`Skip`}
        </button>
      </div>

      {/* Main Middle Content — flex-1 + min-h-0 so lists expand smoothly without clipping or pushing bottom bar off-screen */}
      <div className="my-4 flex min-h-0 flex-1 flex-col gap-3.5 overflow-hidden">
        <div className="shrink-0">
          <h1 className="text-[24px] leading-[30px] font-semibold tracking-[-0.4px] text-foreground">
            {t`Configure AI models`}
          </h1>
          <p className="mt-1 text-label leading-[18px] text-muted-foreground">
            {t`Pick any connection method — you can change it anytime in Settings`}
          </p>
        </div>

        {/* Segmented Tabs — 1:1 pill container, text-only */}
        <div
          role="tablist"
          aria-label={t`AI connection methods`}
          className="grid shrink-0 grid-cols-3 gap-1 rounded-full bg-secondary p-1"
        >
          {(
            [
              {
                id: "cli",
                label: readyCliCount > 0 ? t`Local CLI (${readyCliCount})` : t`Local CLI`,
              },
              { id: "subscription", label: t`Subscriptions` },
              { id: "api", label: t`API Keys` },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleTabChange(tab.id)}
                className={`h-8 rounded-full text-label leading-[16px] font-medium transition-colors ${
                  active
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Tab Panel: CLI */}
        {activeTab === "cli" ? (
          <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden">
            {/* Local CLI Search & Rescan Bar (wired to provider hub capability) */}
            <div className="flex shrink-0 items-center gap-2 px-0.5">
              <ListSearchInput
                query={cliSearchQuery}
                setQuery={setCliSearchQuery}
                label={t`Search local CLIs`}
                placeholder={t`Search local CLIs, tools, or models…`}
                clearLabel={t`Clear search`}
                shape="pill"
                size="default"
                surface="card"
                className="flex-1"
              />
              <button
                type="button"
                disabled={cliLoading || cliRefreshing}
                onClick={() => void loadCliProviders(true)}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-label font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-50"
              >
                <RefreshCw
                  className={`size-3.5 ${cliLoading || cliRefreshing ? "animate-spin" : ""}`}
                />
                <span>{cliLoading || cliRefreshing ? t`Scanning` : t`Rescan`}</span>
              </button>
            </div>

            <div className="rk-scroll flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-0.5 pb-1">
              {cliLoading && !cliSnapshot ? (
                <div className="flex items-center justify-center gap-2.5 rounded-[16px] border border-border bg-card px-4 py-8 text-label text-muted-foreground">
                  <Spinner className="size-4" />
                  <span>{t`Scanning installed local CLI tools and login status…`}</span>
                </div>
              ) : !cliSnapshot ? (
                <FailureStateCard
                  variant="card"
                  title={t`Could not load local CLI list`}
                  error={cliError || t`Could not load local CLI list`}
                  reason={humanizeUiError(cliError, t`Could not load local CLI list`)}
                  primaryAction={{
                    label: (
                      <>
                        <RefreshCw className="size-3.5" />
                        <span>{t`Rescan`}</span>
                      </>
                    ),
                    onClick: () => void loadCliProviders(false),
                  }}
                />
              ) : cliList.length === 0 ? (
                <div className="flex flex-col items-center gap-2 rounded-[16px] border border-border bg-card px-4 py-6 text-center">
                  <p className="text-label text-muted-foreground">
                    {t`No local CLIs matching "${cliSearchQuery.trim()}"`}
                  </p>
                  <button
                    type="button"
                    onClick={() => setCliSearchQuery("")}
                    className="h-7 rounded-full border border-border bg-card px-3 text-label font-medium text-foreground hover:bg-secondary"
                  >
                    {t`Clear search`}
                  </button>
                </div>
              ) : (
                cliList.map((provider) => {
                  const job = activeJobByProvider[provider.id];
                  const jobRunning = job?.status === "running";
                  const jobFailed = job?.status === "failed";
                  const jobSucceeded = job?.status === "succeeded";
                  const progressView =
                    job &&
                    (jobRunning ||
                      (jobSucceeded && job.action === "install" && !provider.installed))
                      ? computeCliJobProgress(job, progressNowMs)
                      : null;
                  const isReady = isCliUsable(provider);
                  const needsLogin = provider.installed && !isReady;
                  const matchesMainRole = Boolean(
                    activeCliAdapterId && provider.adapterProviderId === activeCliAdapterId,
                  );
                  const isSelected = isReady && matchesMainRole;
                  const displayName = CLI_DISPLAY_NAME[provider.id] ?? provider.name;
                  const cardNotice = cliNoticeByProvider[provider.id];
                  const justInstalledNeedsLogin = Boolean(
                    needsLogin && job?.action === "install" && job.status === "succeeded",
                  );

                  const descText = jobRunning
                    ? (progressView?.stage ?? t`Running local CLI task…`)
                    : cardNotice
                      ? cardNotice
                      : isReady
                        ? `${provider.authSummary || t`Installed and signed in locally, ready to use`}${provider.version ? ` · v${provider.version}` : ""}`
                        : needsLogin
                          ? `${provider.version ? `v${provider.version} · ` : ""}${t`Detected locally. Sign in to connect`}`
                          : provider.managedInstallSupported
                            ? t`Not installed yet. Click to download and install in-app`
                            : t`Not installed yet. Install via the official installer`;

                  return (
                    <article
                      key={provider.id}
                      data-testid={`onboarding-cli-card-${provider.id}`}
                      className={`flex flex-col gap-2.5 rounded-[16px] border p-3.5 transition-colors ${
                        isSelected ? "border-primary bg-card" : "border-border bg-card"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <ProviderBrandIcon
                            providerId={provider.id}
                            name={displayName}
                            kind="cli"
                            className="shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-body leading-[20px] font-semibold tracking-[-0.1px] text-foreground">
                                {displayName}
                              </span>
                              {jobRunning ? (
                                <span className="rounded-full bg-secondary px-2 py-0.5 text-caption leading-[15px] font-medium text-foreground">
                                  {job.action === "install" ? t`Installing` : t`Signing in`}
                                </span>
                              ) : isReady ? (
                                <span className="rounded-full bg-success/10 px-2 py-0.5 text-caption leading-[15px] font-medium text-success">
                                  {t`Ready`}
                                </span>
                              ) : needsLogin ? (
                                <span className="rounded-full bg-secondary px-2 py-0.5 text-caption leading-[15px] font-medium text-muted-foreground">
                                  {t`Sign in needed`}
                                </span>
                              ) : (
                                <span className="rounded-full bg-secondary px-2 py-0.5 text-caption leading-[15px] font-medium text-faint-foreground">
                                  {t`Not installed`}
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 truncate text-label leading-[18px] text-muted-foreground">
                              {descText}
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {jobRunning ? (
                            <button
                              type="button"
                              onClick={() => void handleCancelCliJob(job)}
                              className="inline-flex h-8 items-center gap-1 rounded-full border border-border bg-card px-3 text-label font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                            >
                              <X className="size-3" />
                              {t`Cancel`}
                            </button>
                          ) : isReady ? (
                            <button
                              type="button"
                              disabled={savingCliId === provider.id}
                              onClick={() => void applyCliAsMainModel(provider)}
                              className={`h-8 shrink-0 rounded-full px-4 text-label leading-[16px] font-medium transition-colors disabled:opacity-50 ${
                                isSelected
                                  ? "bg-primary text-primary-foreground"
                                  : "border border-border bg-card text-foreground hover:bg-secondary"
                              }`}
                            >
                              {savingCliId === provider.id
                                ? t`Applying…`
                                : isSelected
                                  ? t`Selected`
                                  : t`Use`}
                            </button>
                          ) : needsLogin ? (
                            <button
                              type="button"
                              disabled={!cliSnapshot.managementEnabled}
                              onClick={() => void handleCliAction(provider.id, "login")}
                              className={`h-8 shrink-0 rounded-full px-4 text-label leading-[16px] font-medium transition-colors disabled:opacity-50 ${
                                justInstalledNeedsLogin
                                  ? "bg-primary text-primary-foreground hover:bg-primary/90"
                                  : "border border-border bg-card text-foreground hover:bg-secondary"
                              }`}
                            >
                              {t`Sign in`}
                            </button>
                          ) : provider.managedInstallSupported && cliSnapshot.managementEnabled ? (
                            <button
                              type="button"
                              onClick={() => void handleCliAction(provider.id, "install")}
                              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-label leading-[16px] font-medium text-foreground transition-colors hover:bg-secondary"
                            >
                              <Download className="size-3.5" />
                              {jobFailed ? t`Retry download` : t`Install`}
                            </button>
                          ) : (
                            <a
                              href={provider.docsUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-border bg-card px-3.5 text-label leading-[16px] font-medium text-foreground transition-colors hover:bg-secondary"
                            >
                              {t`Install guide`}
                              <ExternalLink className="size-3" />
                            </a>
                          )}
                        </div>
                      </div>

                      {/* Real-time download / login progress bar */}
                      {progressView ? (
                        <div
                          data-testid={`onboarding-cli-progress-${provider.id}`}
                          className="flex flex-col gap-1.5 rounded-[12px] border border-border bg-secondary/40 px-3 py-2.5"
                        >
                          <div className="flex items-center justify-between gap-2 text-caption">
                            <span className="truncate font-medium text-foreground">
                              {progressView.stage}
                            </span>
                            <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                              {progressView.percent}%
                            </span>
                          </div>
                          <div
                            role="progressbar"
                            aria-label={t`${displayName} progress`}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={progressView.percent}
                            className="h-1.5 w-full overflow-hidden rounded-full bg-secondary"
                          >
                            <div
                              style={{ width: `${progressView.percent}%` }}
                              className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out"
                            />
                          </div>
                          <p className="truncate font-mono text-caption text-muted-foreground">
                            {progressView.detail}
                          </p>
                        </div>
                      ) : null}

                      {/* Inline error recovery when an install/login job fails */}
                      {jobFailed && job.error ? (
                        <InlineFieldError
                          className="text-label"
                          message={`${job.action === "install" ? t`Install failed: ` : t`Sign-in failed: `}${humanizeUiError(job.error)}`}
                        />
                      ) : null}

                      {/* Browser OAuth / Device code / Interactive paste-code prompt during CLI login */}
                      {jobRunning &&
                      (job.verificationUrl || job.deviceCode || job.awaitingInput) ? (
                        <div className="flex flex-col gap-2 rounded-[12px] border border-border bg-card px-3 py-2 text-label">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-muted-foreground">
                              <span>
                                {job.deviceCode
                                  ? t`Code: ${job.deviceCode}`
                                  : job.awaitingInput
                                    ? t`Sign in in your browser, then paste the code below`
                                    : t`Complete authorization in your browser`}
                              </span>
                              {job.deviceCode ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    void navigator.clipboard?.writeText(job.deviceCode ?? "");
                                    setCopiedCodeId(job.jobId);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 text-caption font-medium text-foreground hover:bg-secondary"
                                >
                                  <Copy className="size-3" />
                                  {copiedCodeId === job.jobId ? t`Copied` : t`Copy`}
                                </button>
                              ) : null}
                            </div>
                            {job.verificationUrl ? (
                              <a
                                href={job.verificationUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-medium text-foreground underline"
                              >
                                {t`Open auth page`}
                                <ExternalLink className="size-3" />
                              </a>
                            ) : null}
                          </div>
                          {job.awaitingInput ? (
                            <form
                              className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2"
                              onSubmit={(event) => {
                                event.preventDefault();
                                const code = (authCodeByJobId[job.jobId] ?? "").trim();
                                if (!code || submittingJobInputId === job.jobId) return;
                                setSubmittingJobInputId(job.jobId);
                                setCliError(null);
                                void loomCliProvidersApi
                                  .submitJobInput(job.jobId, code)
                                  .then((updated) => {
                                    setActiveJobByProvider((prev) => ({
                                      ...prev,
                                      [item.id]: updated,
                                    }));
                                    setAuthCodeByJobId((prev) => {
                                      const next = { ...prev };
                                      delete next[job.jobId];
                                      return next;
                                    });
                                  })
                                  .catch((err) => {
                                    setCliError(
                                      errorText(err, t`Failed to submit authorization code`),
                                    );
                                  })
                                  .finally(() => {
                                    setSubmittingJobInputId((curr) =>
                                      curr === job.jobId ? null : curr,
                                    );
                                  });
                              }}
                            >
                              <Input
                                value={authCodeByJobId[job.jobId] ?? ""}
                                onChange={(event) =>
                                  setAuthCodeByJobId((prev) => ({
                                    ...prev,
                                    [job.jobId]: event.target.value,
                                  }))
                                }
                                placeholder={t`Paste authorization code (e.g. 4/0Abc…) or callback URL`}
                                disabled={submittingJobInputId === job.jobId}
                                className="h-8 min-w-[180px] flex-1 font-mono text-caption"
                              />
                              <Button
                                type="submit"
                                size="sm"
                                disabled={
                                  submittingJobInputId === job.jobId ||
                                  !(authCodeByJobId[job.jobId] ?? "").trim()
                                }
                                className="h-8 rounded-full px-3 text-caption"
                              >
                                {submittingJobInputId === job.jobId ? (
                                  <Spinner className="size-3" />
                                ) : null}
                                {t`Complete sign-in`}
                              </Button>
                            </form>
                          ) : null}
                        </div>
                      ) : null}
                    </article>
                  );
                })
              )}

              {cliError && cliSnapshot ? (
                <p role="alert" className="text-label text-destructive">
                  {cliError}
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* Tab Panel: Subscription */}
        {activeTab === "subscription" ? (
          <div className="rk-scroll flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-0.5 pb-1">
            {SUBSCRIPTION_CARDS.map((card) => {
              const cardTitle = i18n._(card.title);
              const cardSubtitle = i18n._(card.subtitle);
              const active = model.provider === card.providerId && model.subscriptionSignIn;
              const isCardAuthorizing = active && (model.oauthPending || Boolean(model.oauth));
              const existingCred = connectedSubCredentials.get(card.providerId);
              const isMainDefault = Boolean(
                existingCred && mainPrimary?.credentialId === existingCred.id,
              );
              const availableInCatalog =
                model.catalog.length === 0 ||
                model.catalog.some((entry) => entry.provider === card.providerId);

              return (
                <article
                  key={card.optionValue}
                  className={`rounded-[16px] border p-4 transition-colors ${
                    isMainDefault ? "border-primary bg-card" : "border-border bg-card"
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-body leading-[20px] font-semibold tracking-[-0.1px] text-foreground">
                          {cardTitle}
                        </span>
                        {existingCred ? (
                          <span className="rounded-full bg-success/10 px-2 py-0.5 text-label leading-[16px] font-medium text-success">
                            {t`Connected`}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 truncate text-label leading-[18px] text-muted-foreground">
                        {existingCred?.label ? t`Connected: ${existingCred.label}` : cardSubtitle}
                      </p>
                    </div>

                    {existingCred ? (
                      <button
                        type="button"
                        disabled={savingSubProvider === card.providerId}
                        onClick={() => void handleUseConnectedSub(existingCred)}
                        className={`h-8 shrink-0 rounded-full px-4 text-label leading-[16px] font-medium transition-colors disabled:opacity-50 ${
                          isMainDefault
                            ? "bg-primary text-primary-foreground"
                            : "border border-border bg-card text-foreground hover:bg-secondary"
                        }`}
                      >
                        {isMainDefault ? t`Selected` : t`Use`}
                      </button>
                    ) : isCardAuthorizing ? (
                      <button
                        type="button"
                        onClick={() => model.cancelOAuthAttempt("replaced")}
                        className="h-8 shrink-0 rounded-full border border-border bg-card px-4 text-label leading-[16px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                      >
                        {t`Cancel sign-in`}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={!availableInCatalog}
                        onClick={() => model.startSubscriptionProvider(card.optionValue, cardTitle)}
                        className={`h-8 shrink-0 rounded-full px-4 text-label leading-[16px] font-medium transition-colors disabled:opacity-50 ${
                          card.primary || active
                            ? "bg-primary text-primary-foreground hover:bg-primary/90"
                            : "border border-border bg-card text-foreground hover:bg-secondary"
                        }`}
                      >
                        {t`Authorize`}
                      </button>
                    )}
                  </div>
                  {active && (model.oauth || model.oauthPending) ? (
                    <SubscriptionSignIn model={model} />
                  ) : null}
                </article>
              );
            })}
            {model.error ? (
              <p role="alert" className="text-label text-destructive">
                {model.error}
              </p>
            ) : null}
          </div>
        ) : null}

        {/* Tab Panel: API */}
        {activeTab === "api" ? (
          <div className="rk-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-0.5 pt-1 pb-1">
            {connectedApiCredentials.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {connectedApiCredentials.map((cred) => (
                  <span
                    key={cred.id}
                    className="inline-flex items-center rounded-full bg-success/10 px-2.5 py-0.5 text-caption font-medium text-success"
                  >
                    {t`Connected · ${cred.label || cred.provider}`}
                  </span>
                ))}
              </div>
            ) : null}
            <ApiConfigurationPanel model={model} fieldId={fieldId} t={t} />
          </div>
        ) : null}
      </div>

      {/* Bottom Action Bar */}
      <div className="flex shrink-0 items-center justify-between border-t border-border pt-4">
        {onBack ? (
          <button
            type="button"
            onClick={() => {
              if (model.oauthPending) model.cancelOAuthAttempt("replaced");
              onBack();
            }}
            className="inline-flex h-10 items-center gap-1 rounded-full px-4 text-label leading-[16px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <ArrowLeft className="size-4" />
            {t`Back`}
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          disabled={submitting}
          onClick={() => void handlePrimaryContinue()}
          className="h-10 rounded-full bg-primary px-6 text-body leading-[20px] font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
        >
          {submitting ? t`Verifying & saving…` : t`Continue`}
        </button>
      </div>
    </OnboardingSplitCard>
  );
}

const softInputClass =
  "h-11 w-full rounded-[12px] border border-border bg-card px-4 text-body text-foreground placeholder:text-faint-foreground transition-colors focus:border-foreground/55 focus:bg-card focus:outline-none focus:ring-0 focus-visible:border-foreground/55 focus-visible:outline-none focus-visible:ring-0";

function ApiConfigurationPanel({
  model,
  fieldId,
  t,
}: {
  model: OnboardingModel;
  fieldId: string;
  t: ReturnType<typeof useLingui>["t"];
}) {
  const {
    acceptsKey,
    accountId,
    apiKey,
    apiProviderItems,
    apiProviderOptions,
    cancelOAuthAttempt,
    compatibleKeyRequired,
    chooseProvider,
    endpointPreset,
    error,
    gatewayId,
    projectId,
    region,
    resourceName,
    isOpenAiCompatible,
    modelId,
    modelItems,
    modelsForProvider,
    needsGateway,
    needsProject,
    needsResourceName,
    needsRouting,
    notice,
    provider,
    providerValue,
    selected,
    setAccountId,
    setGatewayId,
    setProjectId,
    setRegion,
    setResourceName,
    setModelId,
    setThinkingLevel,
    updateApiKey,
  } = model;

  const showSideBySideModel = Boolean(!isOpenAiCompatible && acceptsKey && modelItems.length);
  const selectedApiValue = apiProviderItems.some((item) => item.value === providerValue)
    ? providerValue
    : null;

  return (
    <div className="flex flex-col gap-3">
      <div className={showSideBySideModel ? "grid grid-cols-2 gap-3" : "flex flex-col gap-3"}>
        <div className="flex flex-col gap-1">
          <span className="text-label leading-[16px] font-medium text-muted-foreground">
            {t`Provider`}
          </span>
          <Select
            value={selectedApiValue}
            onValueChange={(value) => {
              if (typeof value !== "string" || !value) return;
              chooseProvider(value);
            }}
            items={apiProviderItems}
          >
            <SelectTrigger
              aria-label={t`Provider`}
              className="h-11 w-full rounded-[12px] border border-border bg-card px-4 text-body focus-visible:border-foreground/55 focus-visible:outline-none focus-visible:ring-0"
            >
              <SelectValue placeholder={t`Select a provider`} />
            </SelectTrigger>
            <SelectContent
              alignItemWithTrigger={false}
              side="bottom"
              align="start"
              sideOffset={6}
              className="max-h-[260px] w-(--anchor-width) bg-card"
            >
              <SelectGroup>
                {apiProviderOptions.main.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectGroup>
              {apiProviderOptions.main.length && apiProviderOptions.rest.length ? (
                <SelectSeparator />
              ) : null}
              <SelectGroup>
                {apiProviderOptions.rest.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        {showSideBySideModel ? (
          <div className="flex flex-col gap-1">
            <span className="text-label leading-[16px] font-medium text-muted-foreground">
              {t`Default model`}
            </span>
            <Select
              value={selected?.id ?? modelId}
              onValueChange={(value) => {
                if (typeof value !== "string" || !value) return;
                if (value === modelId) return;
                cancelOAuthAttempt("replaced");
                setModelId(value);
                setThinkingLevel(null);
              }}
              items={modelItems}
            >
              <SelectTrigger
                aria-label={t`Model`}
                className="h-11 w-full rounded-[12px] border border-border bg-card px-4 font-mono text-label focus-visible:border-foreground/55 focus-visible:outline-none focus-visible:ring-0"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent
                alignItemWithTrigger={false}
                side="bottom"
                align="start"
                sideOffset={6}
                className="max-h-[260px] w-(--anchor-width) bg-card"
              >
                <SelectGroup>
                  {modelsForProvider.map((entry) => (
                    <SelectItem key={`${entry.provider}:${entry.id}`} value={entry.id}>
                      {entry.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
        ) : null}
      </div>

      {provider && selectedApiValue ? (
        <>
          {isOpenAiCompatible && !endpointPreset ? (
            <CompatibleServerUrl model={model} fieldId={fieldId} />
          ) : null}
          {needsRouting && acceptsKey ? (
            <div
              className={
                needsGateway || needsProject ? "grid grid-cols-2 gap-3" : "flex flex-col gap-3"
              }
            >
              <label
                htmlFor={`${fieldId}-account-id`}
                className="flex flex-col gap-1 text-label font-medium text-muted-foreground"
              >
                {needsResourceName ? (
                  <Trans>Azure resource or URL</Trans>
                ) : needsProject ? (
                  <Trans>Project ID</Trans>
                ) : (
                  <Trans>Account ID</Trans>
                )}
                <Input
                  id={`${fieldId}-account-id`}
                  value={needsResourceName ? resourceName : needsProject ? projectId : accountId}
                  placeholder={
                    needsResourceName
                      ? t`my-resource or https://my-resource.openai.azure.com`
                      : undefined
                  }
                  onChange={(event) =>
                    (needsResourceName
                      ? setResourceName
                      : needsProject
                        ? setProjectId
                        : setAccountId)(event.target.value)
                  }
                  autoComplete="off"
                  spellCheck={false}
                  className={softInputClass}
                />
              </label>
              {needsGateway || needsProject ? (
                <label
                  htmlFor={`${fieldId}-gateway-id`}
                  className="flex flex-col gap-1 text-label font-medium text-muted-foreground"
                >
                  {needsProject ? <Trans>Region</Trans> : <Trans>Gateway ID</Trans>}
                  <Input
                    id={`${fieldId}-gateway-id`}
                    value={needsProject ? region : gatewayId}
                    onChange={(event) =>
                      (needsProject ? setRegion : setGatewayId)(event.target.value)
                    }
                    autoComplete="off"
                    spellCheck={false}
                    className={softInputClass}
                  />
                </label>
              ) : null}
            </div>
          ) : null}
          {acceptsKey ? (
            isOpenAiCompatible ? (
              <CompatibleKeyField
                className="flex flex-col gap-1 text-label font-medium text-muted-foreground"
                keyRequired={compatibleKeyRequired}
              >
                <Input
                  aria-label={t`API key`}
                  value={apiKey}
                  onChange={(e) => updateApiKey(e.target.value)}
                  required={compatibleKeyRequired}
                  placeholder={compatibleKeyRequired ? "sk-..." : t`Optional`}
                  type="password"
                  autoComplete="new-password"
                  className={`${softInputClass} font-mono text-label`}
                />
              </CompatibleKeyField>
            ) : (
              <label
                htmlFor={`${fieldId}-api-key`}
                className="flex flex-col gap-1 text-label font-medium text-muted-foreground"
              >
                API Key
                <Input
                  id={`${fieldId}-api-key`}
                  value={apiKey}
                  onChange={(e) => updateApiKey(e.target.value)}
                  placeholder="sk-..."
                  type="password"
                  autoComplete="new-password"
                  className={`${softInputClass} font-mono text-label`}
                />
              </label>
            )
          ) : null}
          {isOpenAiCompatible ? <CompatibleModelSelection model={model} /> : null}
        </>
      ) : null}
      {notice ? (
        <p className="text-label text-success" role="status">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-label text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function CompatibleServerUrl({ model, fieldId }: { model: OnboardingModel; fieldId: string }) {
  const { t, i18n } = useLingui();
  return (
    <label
      htmlFor={`${fieldId}-base-url`}
      className="flex flex-col gap-1 text-label font-medium text-muted-foreground"
    >
      {t`Base URL`}
      <Input
        id={`${fieldId}-base-url`}
        value={model.baseUrl}
        onChange={(e) => model.updateBaseUrl(e.target.value)}
        aria-label={t`OpenAI-compatible server URL`}
        placeholder="http://127.0.0.1:8000/v1"
        autoComplete="off"
        className={`${softInputClass} font-mono text-label`}
      />
    </label>
  );
}

function CompatibleModelSelection({ model }: { model: OnboardingModel }) {
  const { t, i18n } = useLingui();
  const {
    endpointPreset,
    headerRows,
    manualModelId,
    modelId,
    discoverModels,
    probeError,
    probeModels,
    probing,
    resetOpenAiCompatibleProbe,
    setHeaderRows,
    setManualModelId,
    setModelId,
  } = model;

  return (
    <div className="flex flex-col gap-1.5 text-label text-foreground">
      <div className="flex flex-col gap-1">
        <span className="font-medium text-muted-foreground">{t`Default model`}</span>
        {probeModels.length && !manualModelId ? (
          <FoundModelPicker
            models={probeModels}
            value={modelId}
            onChange={(next) => {
              setManualModelId(next === CUSTOM_MODEL_OPTION);
              setModelId(next === CUSTOM_MODEL_OPTION ? "" : next);
            }}
            otherValue={CUSTOM_MODEL_OPTION}
          />
        ) : (
          <Input
            value={modelId}
            onChange={(e) => {
              setManualModelId(true);
              setModelId(e.target.value);
            }}
            aria-label={t`Model id`}
            placeholder="exact-model-id"
            className={`${softInputClass} font-mono text-label`}
          />
        )}
        {probeModels.length && manualModelId ? (
          <Button
            variant="link"
            size="xs"
            className="mt-1 self-start px-0 text-muted-foreground"
            onClick={() => {
              setManualModelId(false);
              setModelId(probeModels[0] ?? "");
            }}
          >
            <Trans>Use a found model</Trans>
          </Button>
        ) : null}
      </div>
      {isUnlistedCompatibleModel(modelId, probeModels) ? (
        <p className="text-muted-foreground" role="status">
          <Trans>The server didn’t list this model.</Trans>
        </p>
      ) : null}
      {probing ? (
        <p className="text-muted-foreground" role="status">
          <Trans>Finding…</Trans>
        </p>
      ) : null}
      {probeError ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-destructive" role="status">
            {probeError}
          </p>
          <Button type="button" variant="outline" size="xs" onClick={discoverModels}>
            <Trans>Try again</Trans>
          </Button>
        </div>
      ) : null}
      {endpointPreset ? null : (
        <Disclosure className="mt-1 text-label text-muted-foreground" summary={t`Advanced`}>
          <ModelHeadersEditor
            rows={headerRows}
            onChange={(rows) => {
              setHeaderRows(rows);
              resetOpenAiCompatibleProbe();
            }}
          />
        </Disclosure>
      )}
    </div>
  );
}

/** Signing in with a subscription: the start button, then the code or link to finish. */
function SubscriptionSignIn({ model }: { model: OnboardingModel }) {
  const {
    beginSelectedSubscriptionSignIn,
    cancelOAuthAttempt,
    codeCopied,
    copyOAuthCode,
    reportSignInStep,
    oauth,
    oauthPending,
    pasteCode,
    selected,
    setPasteCode,
    signInLabel,
    submitOAuthCode,
  } = model;

  return (
    <div className="mt-3">
      <SubscriptionSignInSteps
        oauth={oauth}
        setup={selected?.signInSetup}
        startLabel={signInLabel}
        starting={oauthPending}
        onStart={() => beginSelectedSubscriptionSignIn()}
        onRestart={() => {
          cancelOAuthAttempt("replaced");
          beginSelectedSubscriptionSignIn();
        }}
        codeCopied={codeCopied}
        onCopyCode={copyOAuthCode}
        pasteCode={pasteCode}
        onPasteCodeChange={setPasteCode}
        onSubmitCode={() => void submitOAuthCode()}
        onPageOpened={() => reportSignInStep("page_opened")}
      />
    </div>
  );
}
