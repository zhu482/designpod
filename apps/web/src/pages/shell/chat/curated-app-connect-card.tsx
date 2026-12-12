import { Trans, useLingui } from "@lingui/react/macro";
import { useTimeout } from "@opendesignbot/chat-ui/hooks";
import type { MessageBlock } from "@opendesignbot/contracts";
import {
  appConnectedInput,
  customMcpServerInput,
  findCuratedApp,
  normalizeCuratedEndpoint,
} from "@opendesignbot/core";
import { bestEffort } from "@opendesignbot/logging/best-effort";
import { Button, cn, Input } from "@opendesignbot/ui-web";
import { ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { BuiCard } from "../../../components/ai/primitives";
import { connectMcpOauth } from "../../../lib/integrations/mcp-connect";
import { loomAppClisApi } from "../../../lib/loom/loom-api-client";
import { queryClient, useSpaceQueries } from "../../../lib/query/query";
import { rpc } from "../../../lib/query/rpc";
import { useBoundSpaceId } from "../../../lib/query/space-rpc";
import { errorText } from "../../../lib/query/user-error";
import { useEventListener } from "../../../lib/use-event-listener";

export function CuratedAppConnectCard({
  botId,
  threadId,
  messageId,
  block,
}: {
  botId: string;
  threadId: string;
  messageId?: string;
  block: Extract<MessageBlock, { kind: "app_connect" }>;
}) {
  const { t, i18n } = useLingui();
  const isZh = (i18n?.locale ?? "").toLowerCase().startsWith("zh");
  const spaceId = useBoundSpaceId();
  const queries = useSpaceQueries();
  const curated = findCuratedApp(block.provider);
  const displayName = isZh ? (curated?.nameZh ?? block.name) : (curated?.name ?? block.name);
  const displayDescription = isZh
    ? (curated?.descriptionZh ?? block.description)
    : block.description;
  const displayLogo = block.logo ?? curated?.logo ?? null;
  const connectMode = block.connectMode ?? curated?.connectMode ?? "remote_mcp_oauth";
  const endpoint = block.endpoint ?? curated?.endpoint ?? null;
  const tokenHelpUrl = block.tokenHelpUrl ?? curated?.tokenHelpUrl ?? null;
  const cliAppId = block.cliAppId ?? curated?.cliAppId ?? block.provider;
  const isNoAuthCli =
    cliAppId === "playwright" ||
    cliAppId === "storybook" ||
    cliAppId === "blender" ||
    cliAppId === "youtube";
  const isBrowserCli =
    cliAppId === "feishu" || cliAppId === "dingtalk" || cliAppId === "google-workspace";
  const isTokenFlow =
    connectMode === "remote_mcp_token" ||
    (connectMode === "local_cli" && !isBrowserCli && !isNoAuthCli);

  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<"pending" | "connected">(block.status);
  const [reverifyPending, setReverifyPending] = useState(false);
  const [accountLabel, setAccountLabel] = useState<string | null>(null);
  const [waitingBrowserLogin, setWaitingBrowserLogin] = useState(false);
  const [pollTick, setPollTick] = useState(0);
  const [showTokenForm, setShowTokenForm] = useState(false);
  const [tokenInput, setTokenInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const checkingReturn = useRef(false);
  const effectiveStatus = reverifyPending
    ? "pending"
    : block.status === "connected"
      ? "connected"
      : status;

  async function markConnectedAndRefresh() {
    setStatus("connected");
    setReverifyPending(false);
    setWaitingBrowserLogin(false);
    setShowTokenForm(false);
    await bestEffort(
      "notify curated app connected",
      rpc.onboarding.appConnected(appConnectedInput(botId, threadId, block, messageId)),
    );
    await bestEffort(
      "refresh mcp servers after curated connect",
      queryClient.invalidateQueries({ queryKey: queries.mcp.servers.list.key() }),
    );
  }

  async function refreshCliStatus(options: {
    manual: boolean;
    refreshBackend?: boolean;
    allowReverify?: boolean;
  }) {
    if (checkingReturn.current) return;
    if (effectiveStatus === "connected" && !options.allowReverify) return;
    if (!options.manual && !waitingBrowserLogin) return;
    checkingReturn.current = true;
    if (options.manual) {
      setBusy(true);
      setError(null);
    }
    try {
      const items = await loomAppClisApi.listStatus({ refresh: options.refreshBackend ?? true });
      const matched = items.find((item) => item.id === cliAppId);
      if (matched?.authenticated) {
        await loomAppClisApi.completeChatConnect(cliAppId, {
          botId,
          threadId,
          providerSlug: block.provider,
          ...(messageId ? { messageId } : {}),
        });
        setAccountLabel(matched.accountLabel ?? null);
        setStatus("connected");
        setReverifyPending(false);
        setWaitingBrowserLogin(false);
        setError(null);
        return;
      }
      if (options.allowReverify) {
        setAccountLabel(null);
        setStatus("pending");
        setReverifyPending(true);
        setWaitingBrowserLogin(true);
      }
      if (options.manual) {
        setError(t`Sign-in is not finished yet. Complete it in your browser, then check again.`);
      } else if (waitingBrowserLogin) {
        setPollTick((tick) => tick + 1);
      }
    } catch (err) {
      if (options.manual) {
        setError(errorText(err, t`Could not finish connecting this app`));
      } else if (waitingBrowserLogin) {
        setPollTick((tick) => tick + 1);
      }
    } finally {
      checkingReturn.current = false;
      if (options.manual) {
        setBusy(false);
      }
    }
  }

  const finishErrorFallbackRef = useRef("");
  finishErrorFallbackRef.current = t`Could not finish connecting this app`;

  useEffect(() => {
    if (connectMode !== "local_cli" || !isBrowserCli || effectiveStatus === "connected") return;
    let active = true;
    void (async () => {
      const items = await bestEffort(
        "check curated cli status on mount",
        loomAppClisApi.listStatus(),
      );
      if (!active || !items) return;
      const matched = items.find((item) => item.id === cliAppId);
      if (!matched?.authenticated) return;
      try {
        await loomAppClisApi.completeChatConnect(cliAppId, {
          botId,
          threadId,
          providerSlug: block.provider,
          ...(messageId ? { messageId } : {}),
        });
        if (!active) return;
        setAccountLabel(matched.accountLabel ?? null);
        setStatus("connected");
        setReverifyPending(false);
        setWaitingBrowserLogin(false);
        setError(null);
      } catch (err) {
        if (!active) return;
        setError(errorText(err, finishErrorFallbackRef.current));
      }
    })();
    return () => {
      active = false;
    };
  }, [
    block.provider,
    botId,
    cliAppId,
    connectMode,
    effectiveStatus,
    isBrowserCli,
    messageId,
    threadId,
  ]);

  useTimeout(
    () => {
      void refreshCliStatus({ manual: false });
    },
    waitingBrowserLogin && effectiveStatus !== "connected" ? 2_500 : null,
    pollTick,
  );

  useEventListener(window, "focus", () => {
    if (waitingBrowserLogin && effectiveStatus !== "connected") {
      void refreshCliStatus({ manual: false });
    }
  });

  async function connectRemoteMcp() {
    if (!endpoint) {
      setError(t`Missing MCP endpoint for this app.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const existingServers = await rpc.mcp.servers.list();
      const targetEndpoint = normalizeCuratedEndpoint(endpoint);
      let server = existingServers.find(
        (candidate) => normalizeCuratedEndpoint(candidate.endpoint) === targetEndpoint,
      );
      if (!server) {
        server = await rpc.mcp.servers.create(customMcpServerInput(block.name, endpoint));
      }
      if (connectMode === "remote_mcp_oauth") {
        const result = await connectMcpOauth(
          server.id,
          spaceId,
          messageId ? { botId, threadId, messageId } : undefined,
        );
        if (result === "cancelled") {
          return;
        }
      }
      await bestEffort(
        "assign curated mcp server to bot",
        rpc.mcp.assignments.approve({ botId, serverId: server.id, threadId, messageId }),
      );
      await markConnectedAndRefresh();
    } catch (err) {
      setError(errorText(err, t`Could not connect this app`));
    } finally {
      setBusy(false);
    }
  }

  async function connectBrowserCli() {
    setBusy(true);
    setError(null);
    try {
      if (isNoAuthCli) {
        const installed = await loomAppClisApi.install(cliAppId);
        if (installed.authenticated) {
          await loomAppClisApi.completeChatConnect(cliAppId, {
            botId,
            threadId,
            providerSlug: block.provider,
            ...(messageId ? { messageId } : {}),
          });
          setStatus("connected");
          return;
        }
      }
      const res = await loomAppClisApi.login(cliAppId);
      if (res.status.authenticated) {
        await loomAppClisApi.completeChatConnect(cliAppId, {
          botId,
          threadId,
          providerSlug: block.provider,
          ...(messageId ? { messageId } : {}),
        });
        setAccountLabel(res.status.accountLabel ?? null);
        setStatus("connected");
        setReverifyPending(false);
        return;
      }
      if (res.authUrl) {
        window.open(res.authUrl, "odb-cli-login", "popup,width=560,height=720");
      }
      setWaitingBrowserLogin(true);
    } catch (err) {
      setError(errorText(err, t`Could not sign in to this app`));
    } finally {
      setBusy(false);
    }
  }

  async function submitToken() {
    const trimmed = tokenInput.trim();
    if (!trimmed) {
      setError(t`Enter an access token first.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await loomAppClisApi.configureToken(cliAppId || block.provider, {
        token: trimmed,
        ...(endpoint ? { endpoint } : {}),
        botId,
        threadId,
        ...(messageId ? { messageId } : {}),
      });
      setTokenInput("");
      setStatus("connected");
      setShowTokenForm(false);
      await bestEffort(
        "refresh mcp servers after token save",
        queryClient.invalidateQueries({ queryKey: queries.mcp.servers.list.key() }),
      );
    } catch (err) {
      setError(errorText(err, t`Could not save token`));
    } finally {
      setBusy(false);
    }
  }

  function handlePrimaryClick() {
    if (isTokenFlow) {
      setShowTokenForm((prev) => !prev);
      setError(null);
      return;
    }
    if (connectMode === "local_cli") {
      if (waitingBrowserLogin) {
        void refreshCliStatus({ manual: true });
      } else {
        void connectBrowserCli();
      }
      return;
    }
    void connectRemoteMcp();
  }

  const protocolTag = connectMode === "local_cli" ? "CLI · MCP" : "MCP";
  const statusLabel =
    effectiveStatus === "connected"
      ? accountLabel
        ? t`Connected · ${accountLabel}`
        : t`Connected`
      : waitingBrowserLogin
        ? t`Awaiting browser sign-in`
        : t`Not connected`;
  const summaryText =
    effectiveStatus !== "connected" && waitingBrowserLogin
      ? t`Finish signing in via your browser, then return here to continue.`
      : displayDescription;

  return (
    <BuiCard
      role="group"
      aria-label={t`${displayName} connection`}
      className="w-full max-w-[440px] p-4 shadow-[0_10px_28px_rgba(20,21,24,0.05),0_1px_2px_rgba(20,21,24,0.03)]"
    >
      <div className="flex items-start gap-3">
        {displayLogo ? (
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-border/70 bg-card dark:bg-favicon-plate">
            <img src={displayLogo} alt="" className="h-5.5 w-5.5 object-contain" />
          </span>
        ) : (
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-border/70 bg-card text-body-lg font-medium text-foreground">
            {Array.from(displayName)[0]?.toUpperCase()}
          </span>
        )}

        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-body-lg font-semibold leading-tight text-foreground">
                  {displayName}
                </span>
                <span className="font-mono text-label text-muted-foreground">{protocolTag}</span>
              </div>

              <div role="status" className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={cn(
                    "h-1.5 w-1.5 shrink-0 rounded-full",
                    effectiveStatus === "connected"
                      ? "bg-success"
                      : waitingBrowserLogin || busy
                        ? "bg-warning"
                        : "bg-muted-foreground/45",
                    busy && "motion-safe:animate-pulse",
                  )}
                />
                <span className="text-label text-muted-foreground">{statusLabel}</span>
              </div>
            </div>

            {effectiveStatus === "connected" ? (
              isBrowserCli ? (
                <Button
                  size="sm"
                  shape="pill"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void refreshCliStatus({ manual: true, allowReverify: true })}
                >
                  {busy ? t`Checking…` : t`Verify again`}
                </Button>
              ) : null
            ) : (
              <Button size="sm" shape="pill" disabled={busy} onClick={handlePrimaryClick}>
                {busy
                  ? waitingBrowserLogin
                    ? t`Checking…`
                    : t`Connecting…`
                  : waitingBrowserLogin
                    ? t`Check sign-in`
                    : showTokenForm
                      ? t`Hide`
                      : t`Connect`}
              </Button>
            )}
          </div>

          {summaryText ? (
            <p className="text-body-sm leading-relaxed text-muted-foreground">{summaryText}</p>
          ) : null}

          {effectiveStatus !== "connected" && showTokenForm ? (
            <div className="space-y-2 border-t border-border/60 pt-2.5">
              <div className="flex items-center justify-between gap-2 text-label text-muted-foreground">
                <span>
                  <Trans>Paste personal access token</Trans>
                </span>
                {tokenHelpUrl ? (
                  <a
                    href={tokenHelpUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-foreground underline-offset-2 hover:underline"
                  >
                    <span>
                      <Trans>Get token</Trans>
                    </span>
                    <ExternalLink className="size-3" />
                  </a>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                <Input
                  size="sm"
                  type="password"
                  value={tokenInput}
                  placeholder={t`Paste access token`}
                  aria-label={t`${displayName} access token`}
                  onChange={(event) => setTokenInput(event.target.value)}
                />
                <Button size="sm" shape="pill" disabled={busy} onClick={() => void submitToken()}>
                  {busy ? t`Saving…` : t`Save`}
                </Button>
              </div>
            </div>
          ) : null}

          {error ? (
            <p role="alert" className="text-label text-destructive">
              {error}
            </p>
          ) : null}
        </div>
      </div>
    </BuiCard>
  );
}
