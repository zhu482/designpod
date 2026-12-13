import { useLingui } from "@lingui/react/macro";
import type { LoomFigmaTokenStatus } from "@designpod/canvas-contracts/ipc";
import { useTimeout } from "@designpod/chat-ui/hooks";
import { InlineFieldError } from "@designpod/ui-web";
import { bestEffort } from "@designpod/logging/best-effort";
import { ArrowLeft, Check, Frame, Globe, MessageSquare, Sparkles } from "lucide-react";
import type { ComponentType } from "react";
import { useCallback, useEffect, useState } from "react";
import { FigmaTokenSetupDialog } from "../../components/settings/FigmaTokenSetupDialog";
import type { LoomAppCliStatus } from "../../lib/loom/loom-api-client";
import { loomAppClisApi, loomFigmaApi } from "../../lib/loom/loom-api-client";
import { useEventListener } from "../../lib/use-event-listener";
import { OnboardingSplitCard } from "./OnboardingSplitCard";

const ONBOARDING_APP_IDS = ["feishu", "dingtalk", "google-workspace", "figma"] as const;
type OnboardingAppId = (typeof ONBOARDING_APP_IDS)[number];
/** Apps that sign in through their CLI; Figma connects with a token in its own dialog. */
type OnboardingCliAppId = Exclude<OnboardingAppId, "figma">;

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
  const { t, i18n } = useLingui();
  const chinese = i18n.locale.startsWith("zh");
  const [statuses, setStatuses] = useState<Record<string, LoomAppCliStatus>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);
  const [waitingId, setWaitingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [figmaStatus, setFigmaStatus] = useState<LoomFigmaTokenStatus | null>(null);
  const [figmaDialogOpen, setFigmaDialogOpen] = useState(false);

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
  }, []);

  useEffect(() => {
    void refreshStatuses(true);
    void bestEffort("load onboarding figma status", loomFigmaApi.tokenStatus()).then((status) => {
      if (status) setFigmaStatus(status);
    });
  }, [refreshStatuses]);

  useEventListener(window, "focus", () => {
    void refreshStatuses(true);
  });

  useTimeout(() => {
    if (waitingId) {
      setFailedId(waitingId);
      setWaitingId(null);
      setNotice(null);
    }
  }, waitingId ? 600_000 : null, waitingId);

  const waitingStatus = waitingId ? statuses[waitingId] : null;
  useTimeout(() => void refreshStatuses(false), waitingId ? 2500 : null, statuses);
  useEffect(() => {
    if (!waitingStatus?.authenticated && !waitingStatus?.lastError) return;
    setWaitingId(null);
    setNotice(null);
  }, [waitingStatus]);

  async function handleConnect(appId: OnboardingAppId) {
    if (appId === "figma") {
      setNotice(null);
      setFigmaDialogOpen(true);
      return;
    }
    await connectCliApp(appId);
  }

  async function connectCliApp(appId: OnboardingCliAppId) {
    if (busyId) return;
    const popup = window.open("about:blank", "_blank", "popup,width=560,height=720");
    if (popup) popup.opener = null;
    setFailedId(null);
    setWaitingId(null);
    setBusyId(appId);
    setNotice(null);
    try {
      const res = await loomAppClisApi.login(appId);
      setStatuses((prev) => ({ ...prev, [appId]: res.status }));
      if (res.status.authenticated) {
        popup?.close();
        setWaitingId(null);
        setNotice(
          res.status.accountLabel
            ? t`${res.status.name} connected (${res.status.accountLabel}).`
            : t`${res.status.name} connected.`,
        );
      } else {
        if (res.authUrl) {
          if (popup && !popup.closed) popup.location.replace(res.authUrl);
          else window.location.assign(res.authUrl);
        } else {
          popup?.close();
        }
        if (!res.pending && !res.authUrl) {
          setFailedId(appId);
          setNotice(null);
          return;
        }
        setWaitingId(appId);
        setNotice(
          t`Complete ${res.status.name} sign-in in your browser, then return here to continue.`,
        );
      }
    } catch {
      popup?.close();
      setFailedId(appId);
      setNotice(null);
    } finally {
      setBusyId(null);
    }
  }

  const feishu = statuses.feishu;
  const dingtalk = statuses.dingtalk;
  const googleWorkspace = statuses["google-workspace"];
  const figmaConnected = Boolean(figmaStatus?.configured);
  const anyConnected = Boolean(
    feishu?.authenticated ||
      dingtalk?.authenticated ||
      googleWorkspace?.authenticated ||
      figmaConnected,
  );

  const cards = [
    {
      id: "feishu" as const,
      title: t`Feishu`,
      summary: t`Read Feishu docs, wikis, and group requests straight into your canvas.`,
      status: feishu,
      logo: "/loom/apps/feishu.png",
      icon: MessageSquare,
    },
    {
      id: "dingtalk" as const,
      title: t`DingTalk`,
      summary: t`Sign in with DingTalk to pull docs and share finished designs back to groups.`,
      status: dingtalk,
      logo: "/loom/apps/dingtalk.png",
      icon: Sparkles,
    },
    {
      id: "google-workspace" as const,
      title: t`Google Workspace`,
      summary: t`Sign in once via gws CLI to connect Drive, Docs, Sheets, Slides, Gmail, and Calendar.`,
      status: googleWorkspace,
      logo: "/loom/apps/google-drive.svg",
      icon: Globe,
    },
    {
      id: "figma" as const,
      title: t`Figma`,
      summary: t`Paste Figma frames and links onto the canvas exactly as they look in Figma.`,
      status: {
        authenticated: figmaConnected,
        accountLabel: figmaStatus?.accountLabel ?? null,
        lastError: null,
      },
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
      <div className="rk-scroll my-4 flex min-h-0 flex-1 flex-col justify-center-safe gap-4 overflow-y-auto px-0.5">
        <div>
          <h1 className="text-[24px] leading-[30px] font-semibold tracking-[-0.4px] text-foreground">
            {t`Connect your team workspace`}
          </h1>
          <p className="mt-1 text-label leading-[18px] text-muted-foreground">
            {t`Optional: sign in with one click so your AI can read docs and deliver designs directly.`}
          </p>
        </div>

        <div className="flex flex-col gap-2.5">
          {cards.map((card) => {
            const connected = Boolean(card.status?.authenticated);
            const busy = busyId === card.id;
            const label = card.status?.accountLabel;
            return (
              <article
                key={card.id}
                data-testid={`onboarding-app-card-${card.id}`}
                className="flex items-center justify-between gap-3 rounded-[16px] border border-border bg-card p-4"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <OnboardingAppLogo logo={card.logo} fallbackIcon={card.icon} />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-body leading-[20px] font-semibold tracking-[-0.1px] text-foreground">
                        {card.title}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-label leading-[16px] font-medium ${
                          connected
                            ? "bg-success/10 text-success"
                            : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {connected ? (label ?? t`Connected`) : t`Not connected`}
                      </span>
                    </div>
                    <p className="mt-1 text-label leading-[18px] text-muted-foreground">
                      {card.summary}
                    </p>
                    {!connected && (failedId === card.id || card.status?.lastError) ? (
                      <InlineFieldError message={
                        card.status?.lastError === "user_login_required"
                          ? (chinese ? "应用已配置。请再点一次登录，授权你的个人账号。" : t`App configured. Sign in again to authorize your user account.`)
                          : card.status?.lastError === "authorization_denied"
                          ? (chinese ? "授权被拒绝。请检查账号或组织权限后重新登录。" : t`Authorization denied. Check account or organization permissions and try again.`)
                          : card.status?.lastError === "authorization_network_error"
                            ? (chinese ? "授权服务连接失败。请检查网络或代理后重新登录。" : t`Cannot reach the authorization service. Check your network or proxy and try again.`)
                            : (chinese ? "未取得有效登录凭据。请重新登录并完成浏览器授权。" : t`No valid credentials received. Sign in again and complete authorization in your browser.`)
                      } />
                    ) : null}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyId !== null}
                  onClick={() => void handleConnect(card.id)}
                  className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-4 text-label leading-[16px] font-medium transition-colors disabled:opacity-50 ${
                    connected
                      ? "bg-muted text-muted-foreground"
                      : "border border-border bg-card text-foreground hover:bg-muted"
                  }`}
                >
                  {connected ? <Check className="size-3.5" /> : null}
                  <span>
                    {card.id === "figma"
                      ? connected
                        ? t`Connected`
                        : t`Connect`
                      : busy
                        ? t`Signing in…`
                        : connected
                          ? t`Signed in`
                          : t`Sign in`}
                  </span>
                </button>
              </article>
            );
          })}
        </div>

        {notice ? (
          <p
            role="status"
            className="rounded-[12px] bg-secondary/80 px-3.5 py-2.5 text-label leading-[18px] text-muted-foreground"
          >
            {notice}
          </p>
        ) : null}
      </div>

      {figmaDialogOpen ? (
        <FigmaTokenSetupDialog
          open
          onOpenChange={setFigmaDialogOpen}
          onConnected={(status) => {
            setFigmaStatus(status);
            setNotice(
              status.accountLabel
                ? t`Figma connected (${status.accountLabel}).`
                : t`Figma connected.`,
            );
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
