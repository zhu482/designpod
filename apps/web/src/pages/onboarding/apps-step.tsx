import type { LoomFigmaTokenStatus } from "@designpod/canvas-contracts/ipc";
import { useTimeout } from "@designpod/chat-ui/hooks";
import { bestEffort } from "@designpod/logging/best-effort";
import { InlineFieldError } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  ExternalLink,
  Frame,
  GitBranch,
  Globe,
  Loader2,
  MessageSquare,
  Sparkles,
} from "lucide-react";
import type { ComponentType } from "react";
import { useCallback, useEffect, useState } from "react";
import { FigmaTokenSetupDialog } from "../../components/settings/FigmaTokenSetupDialog";
import type { LoomAppCliStatus } from "../../lib/loom/loom-api-client";
import { loomAppClisApi, loomFigmaApi } from "../../lib/loom/loom-api-client";
import { errorText } from "../../lib/query/user-error";
import { useEventListener } from "../../lib/use-event-listener";
import { OnboardingSplitCard } from "./OnboardingSplitCard";

const ONBOARDING_APP_IDS = ["feishu", "dingtalk", "google-workspace", "github", "figma"] as const;
type OnboardingAppId = (typeof ONBOARDING_APP_IDS)[number];
/** Apps that sign in through their CLI; Figma connects with a token in its own dialog. */
type OnboardingCliAppId = Exclude<OnboardingAppId, "figma">;

interface PendingDeviceAuth {
  readonly appId: OnboardingCliAppId;
  readonly appName: string;
  readonly authUrl?: string;
  readonly deviceCode?: string;
}

function OnboardingAppLogo({
  logo,
  fallbackIcon: FallbackIcon,
}: {
  logo: string;
  fallbackIcon: ComponentType<{ className?: string }>;
}) {
  const [failed, setFailed] = useState(false);
  if (!failed) {
    return (
      <img
        src={logo}
        alt=""
        onError={() => setFailed(true)}
        className="size-10 shrink-0 rounded-[12px] border border-border bg-favicon-plate object-contain p-1.5"
      />
    );
  }
  return (
    <div className="flex size-10 shrink-0 items-center justify-center rounded-[12px] border border-border bg-card text-foreground">
      <FallbackIcon className="size-[18px]" />
    </div>
  );
}

export function AppsStep({
  onBack,
  onSkip,
  onComplete,
}: {
  onBack: () => void;
  onSkip: () => void;
  onComplete: () => void;
}) {
  const { t } = useLingui();
  const [statuses, setStatuses] = useState<Record<string, LoomAppCliStatus>>({});
  const [installingId, setInstallingId] = useState<OnboardingCliAppId | null>(null);
  const [installPollTick, setInstallPollTick] = useState(0);
  const [installStartedAt, setInstallStartedAt] = useState<number>(0);
  const [progressNowMs, setProgressNowMs] = useState<number>(() => Date.now());
  const [signingInId, setSigningInId] = useState<OnboardingCliAppId | null>(null);
  const [failedId, setFailedId] = useState<OnboardingCliAppId | null>(null);
  const [waitingId, setWaitingId] = useState<OnboardingCliAppId | null>(null);
  const [authPollTick, setAuthPollTick] = useState(0);
  const [pendingAuth, setPendingAuth] = useState<PendingDeviceAuth | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: "info" | "error" } | null>(null);
  const [figmaStatus, setFigmaStatus] = useState<LoomFigmaTokenStatus | null>(null);
  const [figmaDialogOpen, setFigmaDialogOpen] = useState(false);

  const busyId = installingId ?? signingInId;

  const refreshStatuses = useCallback(async (refresh = false) => {
    const items = await bestEffort(
      "load onboarding app cli statuses",
      loomAppClisApi.listStatus({ refresh }),
    );
    if (!items) return;
    const next: Record<string, LoomAppCliStatus> = {};
    for (const item of items) {
      next[item.id] = item;
    }
    setStatuses(next);
    setWaitingId((current) => {
      if (current && next[current]?.authenticated) {
        setPendingAuth((auth) => (auth?.appId === current ? null : auth));
        return null;
      }
      return current;
    });
  }, []);

  useEffect(() => {
    void refreshStatuses(true);
    void bestEffort("load onboarding figma status", loomFigmaApi.tokenStatus()).then((status) => {
      if (status) setFigmaStatus(status);
    });
  }, [refreshStatuses]);

  // Poll live install progress every 500ms while downloading a CLI.
  useTimeout(
    () => {
      setProgressNowMs(Date.now());
      void refreshStatuses(false).finally(() => setInstallPollTick((tick) => tick + 1));
    },
    installingId ? 500 : null,
    `${installingId ?? ""}:${installPollTick}`,
  );

  // Poll auth status while waiting for the user to finish browser sign-in.
  useTimeout(
    () => {
      void refreshStatuses(true).finally(() => setAuthPollTick((tick) => tick + 1));
    },
    waitingId ? 2500 : null,
    `${waitingId ?? ""}:${authPollTick}`,
  );

  useEventListener(window, "focus", () => {
    void refreshStatuses(true);
  });

  useTimeout(
    () => {
      if (waitingId) {
        setFailedId(waitingId);
        setWaitingId(null);
        setPendingAuth(null);
        setNotice(null);
      }
    },
    waitingId ? 600_000 : null,
    waitingId,
  );

  const waitingStatus = waitingId ? statuses[waitingId] : null;
  useEffect(() => {
    if (!waitingStatus?.authenticated && !waitingStatus?.lastError) return;
    setWaitingId(null);
    if (waitingStatus.authenticated) {
      setPendingAuth(null);
      setFailedId(null);
    }
  }, [waitingStatus]);

  async function installCliApp(appId: OnboardingCliAppId) {
    if (busyId) return;
    setInstallingId(appId);
    setInstallStartedAt(Date.now());
    setProgressNowMs(Date.now());
    setNotice(null);
    setPendingAuth(null);
    try {
      const status = await loomAppClisApi.install(appId);
      setStatuses((prev) => ({ ...prev, [appId]: status }));
      setNotice({
        tone: "info",
        text: status.authenticated
          ? t`${status.name} is ready (${status.accountLabel ?? t`Signed in`}).`
          : t`${status.name} CLI (${status.binary}) installed. Click Sign in to connect your account.`,
      });
    } catch (err) {
      setNotice({
        tone: "error",
        text: errorText(err, t`Could not install CLI`),
      });
      await refreshStatuses(false);
    } finally {
      setInstallingId(null);
    }
  }

  async function connectCliApp(appId: OnboardingCliAppId) {
    if (busyId) return;
    // Open popup synchronously inside the user gesture so browsers never block it.
    const popup = window.open("about:blank", "_blank", "popup,width=600,height=760");
    if (popup) popup.opener = null;
    setFailedId(null);
    setWaitingId(null);
    setSigningInId(appId);
    setNotice(null);
    setPendingAuth(null);
    try {
      const res = await loomAppClisApi.login(appId);
      setStatuses((prev) => ({ ...prev, [appId]: res.status }));
      if (res.status.authenticated) {
        popup?.close();
        setWaitingId(null);
        setNotice({
          tone: "info",
          text: res.status.accountLabel
            ? t`${res.status.name} connected (${res.status.accountLabel}).`
            : t`${res.status.name} connected.`,
        });
      } else {
        if (res.authUrl) {
          if (popup && !popup.closed) popup.location.replace(res.authUrl);
          else window.open(res.authUrl, "odb-onboarding-app-login", "popup,width=600,height=760");
        } else {
          popup?.close();
        }
        if (!res.pending && !res.authUrl) {
          setFailedId(appId);
          setNotice(null);
          return;
        }
        setWaitingId(appId);
        if (res.deviceCode || res.authUrl) {
          setPendingAuth({
            appId,
            appName: res.status.name,
            authUrl: res.authUrl,
            deviceCode: res.deviceCode,
          });
        }
        setNotice({
          tone: "info",
          text: res.deviceCode
            ? t`Enter code ${res.deviceCode} in your browser to finish signing in to ${res.status.name}.`
            : t`Complete ${res.status.name} sign-in in your browser, then return here to continue.`,
        });
      }
    } catch (err) {
      popup?.close();
      setFailedId(appId);
      setNotice({
        tone: "error",
        text: errorText(err, t`Could not sign in`),
      });
    } finally {
      setSigningInId(null);
    }
  }

  async function handleCardAction(appId: OnboardingAppId, installed: boolean) {
    if (appId === "figma") {
      setNotice(null);
      setFigmaDialogOpen(true);
      return;
    }
    if (!installed) {
      await installCliApp(appId);
      return;
    }
    await connectCliApp(appId);
  }

  const feishu = statuses.feishu;
  const dingtalk = statuses.dingtalk;
  const googleWorkspace = statuses["google-workspace"];
  const github = statuses.github;
  const figmaConnected = Boolean(figmaStatus?.configured);
  const anyConnected = Boolean(
    feishu?.authenticated ||
      dingtalk?.authenticated ||
      googleWorkspace?.authenticated ||
      github?.authenticated ||
      figmaConnected,
  );

  const cards = [
    {
      id: "feishu" as const,
      title: t`Feishu`,
      summary: t`Read Feishu docs, wikis, and group requests straight into your canvas.`,
      status: feishu,
      requiresCli: true,
      logo: "/loom/apps/feishu.png",
      icon: MessageSquare,
    },
    {
      id: "dingtalk" as const,
      title: t`DingTalk`,
      summary: t`Sign in with DingTalk to pull docs and share finished designs back to groups.`,
      status: dingtalk,
      requiresCli: true,
      logo: "/loom/apps/dingtalk.png",
      icon: Sparkles,
    },
    {
      id: "google-workspace" as const,
      title: t`Google Workspace`,
      summary: t`Sign in once via gws CLI to connect Drive, Docs, Sheets, Slides, Gmail, and Calendar.`,
      status: googleWorkspace,
      requiresCli: true,
      logo: "/loom/apps/google-drive.svg",
      icon: Globe,
    },
    {
      id: "github" as const,
      title: t`GitHub`,
      summary: t`Connect via gh CLI to read repos, issues, and PRs or publish design assets.`,
      status: github,
      requiresCli: true,
      logo: "/loom/apps/github.svg",
      icon: GitBranch,
    },
    {
      id: "figma" as const,
      title: t`Figma`,
      summary: t`Paste Figma frames and links onto the canvas exactly as they look in Figma.`,
      status: {
        installed: true,
        authenticated: figmaConnected,
        accountLabel: figmaStatus?.accountLabel ?? null,
        installProgress: null,
        lastError: null,
      },
      requiresCli: false,
      logo: "/loom/apps/figma.png",
      icon: Frame,
    },
  ];

  return (
    <OnboardingSplitCard artwork="studio" surface="onboarding">
      {/* Top Bar */}
      <div className="flex shrink-0 items-center justify-between">
        <span className="text-label leading-[16px] font-medium text-muted-foreground">
          {t`Optional step`}
        </span>
        <button
          type="button"
          onClick={onSkip}
          className="h-8 rounded-full px-3.5 text-label leading-[16px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        >
          {t`Skip`}
        </button>
      </div>

      {/* Middle App Connection Cards */}
      <div className="rk-scroll my-4 flex min-h-0 flex-1 flex-col justify-center-safe gap-3.5 overflow-y-auto px-0.5">
        <div>
          <h1 className="text-[24px] leading-[30px] font-semibold tracking-[-0.4px] text-foreground">
            {t`Connect your team workspace`}
          </h1>
          <p className="mt-1 text-label leading-[18px] text-muted-foreground">
            {t`Optional: install a CLI and sign in so your AI can read docs and deliver designs directly.`}
          </p>
        </div>

        <div className="flex flex-col gap-2">
          {cards.map((card) => {
            const installed = !card.requiresCli || Boolean(card.status?.installed);
            const connected = Boolean(card.status?.authenticated);
            const isInstalling = installingId === card.id;
            const isSigningIn = signingInId === card.id;
            const label = card.status?.accountLabel;

            const elapsedSec = isInstalling
              ? Math.max(0, (progressNowMs - installStartedAt) / 1000)
              : 0;
            const serverProgress = card.status?.installProgress;
            const progressPercent = isInstalling
              ? Math.max(
                  serverProgress?.percent ?? 0,
                  Math.min(92, Math.round(12 + elapsedSec * 3.5)),
                )
              : 0;
            const progressStage = serverProgress?.stage ?? t`Downloading CLI…`;
            const progressDetail = serverProgress?.detail ?? "";

            const badgeText = connected
              ? (label ?? t`Connected`)
              : !installed
                ? t`CLI not installed`
                : card.requiresCli
                  ? t`CLI ready`
                  : t`Not connected`;

            return (
              <article
                key={card.id}
                data-testid={`onboarding-app-card-${card.id}`}
                className="flex flex-col gap-2.5 rounded-[16px] border border-border bg-card p-3.5"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <OnboardingAppLogo logo={card.logo} fallbackIcon={card.icon} />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-body leading-[20px] font-semibold tracking-[-0.1px] text-foreground">
                          {card.title}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-label leading-[16px] font-medium ${
                            connected
                              ? "bg-success/10 text-success"
                              : installed && card.requiresCli
                                ? "bg-secondary text-foreground"
                                : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {badgeText}
                        </span>
                      </div>
                      <p className="mt-0.5 text-label leading-[17px] text-muted-foreground">
                        {card.summary}
                      </p>
                      {!connected && (failedId === card.id || card.status?.lastError) ? (
                        <InlineFieldError
                          message={
                            card.status?.lastError === "user_login_required"
                              ? t`App configured. Sign in again to authorize your user account.`
                              : card.status?.lastError === "authorization_denied"
                                ? t`Authorization denied. Check account or organization permissions and try again.`
                                : card.status?.lastError === "authorization_network_error"
                                  ? t`Cannot reach the authorization service. Check your network or proxy and try again.`
                                  : card.status?.lastError === "authorization_incomplete"
                                    ? t`No valid credentials received. Sign in again and complete authorization in your browser.`
                                    : (card.status?.lastError ??
                                      t`No valid credentials received. Sign in again and complete authorization in your browser.`)
                          }
                        />
                      ) : null}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => void handleCardAction(card.id, installed)}
                    className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-label leading-[16px] font-medium transition-colors disabled:opacity-50 ${
                      connected
                        ? "bg-muted text-muted-foreground"
                        : !installed
                          ? "bg-primary text-primary-foreground hover:bg-primary/90"
                          : "border border-border bg-card text-foreground hover:bg-muted"
                    }`}
                  >
                    {isInstalling || isSigningIn ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : connected ? (
                      <Check className="size-3.5" />
                    ) : !installed ? (
                      <Download className="size-3.5" />
                    ) : null}
                    <span>
                      {card.id === "figma"
                        ? connected
                          ? t`Connected`
                          : t`Connect`
                        : isInstalling
                          ? t`Downloading…`
                          : !installed
                            ? t`Download CLI`
                            : isSigningIn
                              ? t`Signing in…`
                              : connected
                                ? t`Signed in`
                                : t`Sign in`}
                    </span>
                  </button>
                </div>

                {/* Live CLI download progress bar */}
                {isInstalling ? (
                  <div
                    data-testid={`onboarding-app-progress-${card.id}`}
                    className="space-y-1.5 border-t border-border/60 pt-2.5"
                  >
                    <div className="flex items-center justify-between text-caption text-muted-foreground">
                      <span className="truncate font-medium text-foreground">{progressStage}</span>
                      <span className="tabular-nums">{progressPercent}%</span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label={t`${card.title} download progress`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={progressPercent}
                      className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
                    >
                      <div
                        className="h-full rounded-full bg-primary transition-[width] duration-300"
                        style={{ width: `${progressPercent}%` }}
                      />
                    </div>
                    {progressDetail ? (
                      <p className="truncate font-mono text-[11px] text-muted-foreground">
                        {progressDetail}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                {/* Device-flow verification code (e.g. GitHub / DingTalk) */}
                {pendingAuth && pendingAuth.appId === card.id ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-secondary/70 px-3 py-2 text-label">
                    <div className="flex items-center gap-2">
                      {pendingAuth.deviceCode ? (
                        <>
                          <span className="text-muted-foreground">{t`Code:`}</span>
                          <code className="rounded bg-card px-2 py-0.5 font-mono font-semibold text-foreground">
                            {pendingAuth.deviceCode}
                          </code>
                          <button
                            type="button"
                            onClick={() => {
                              if (!pendingAuth.deviceCode) return;
                              void navigator.clipboard?.writeText(pendingAuth.deviceCode);
                              setCopiedCode(true);
                              window.setTimeout(() => setCopiedCode(false), 1800);
                            }}
                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-caption text-muted-foreground hover:bg-muted hover:text-foreground"
                          >
                            <Copy className="size-3" />
                            <span>{copiedCode ? t`Copied` : t`Copy`}</span>
                          </button>
                        </>
                      ) : null}
                    </div>
                    {pendingAuth.authUrl ? (
                      <a
                        href={pendingAuth.authUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-2"
                      >
                        <span>{t`Open sign-in page`}</span>
                        <ExternalLink className="size-3" />
                      </a>
                    ) : null}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>

        {notice ? (
          <p
            role={notice.tone === "error" ? "alert" : "status"}
            className={`rounded-[12px] px-3.5 py-2.5 text-label leading-[18px] ${
              notice.tone === "error"
                ? "bg-destructive/10 text-destructive"
                : "bg-secondary/80 text-muted-foreground"
            }`}
          >
            {notice.text}
          </p>
        ) : null}
      </div>

      {figmaDialogOpen ? (
        <FigmaTokenSetupDialog
          open
          onOpenChange={setFigmaDialogOpen}
          onConnected={(status) => {
            setFigmaStatus(status);
            setNotice({
              tone: "info",
              text: status.accountLabel
                ? t`Figma connected (${status.accountLabel}).`
                : t`Figma connected.`,
            });
          }}
        />
      ) : null}

      {/* Bottom Action Bar */}
      <div className="flex shrink-0 items-center justify-between border-t border-border pt-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex h-10 items-center gap-1 rounded-full px-4 text-label leading-[16px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          {t`Back`}
        </button>
        <button
          type="button"
          onClick={onComplete}
          className="h-10 rounded-full bg-primary px-6 text-body leading-[20px] font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
        >
          {anyConnected ? t`Enter workspace` : t`Skip for now`}
        </button>
      </div>
    </OnboardingSplitCard>
  );
}

export { ONBOARDING_APP_IDS };
