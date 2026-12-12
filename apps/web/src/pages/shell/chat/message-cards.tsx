import { Trans, useLingui } from "@lingui/react/macro";
import { useLinkPrompt } from "@opendesignbot/chat-ui/web";
import type { MessageBlock } from "@opendesignbot/contracts";
import {
  appConnectedInput,
  appConnectRequest,
  appConnectState,
  CURATED_CLI_CONNECTOR_ID,
  CURATED_MCP_CONNECTOR_ID,
  waitForSignIn,
} from "@opendesignbot/core";
import { Button, cn, Dialog, DialogClose, DialogContent, DialogTitle } from "@opendesignbot/ui-web";
import { useQuery } from "@tanstack/react-query";
import { LocateFixed, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { BuiCard, SuccessPop } from "../../../components/ai/primitives";
import { ErrorNotice } from "../../../components/ErrorNotice";
import { IconTooltip } from "../../../components/IconTooltip";
import { OptionRow } from "../../../components/messages/OptionRow";
import { connectMcpOauth } from "../../../lib/integrations/mcp-connect";
import { chatImageCardId } from "../../../lib/loom/chat-canvas-sync-layout";
import { useLocateChatArtifact, useSendToCanvas } from "../../../lib/loom/loom-canvas-navigation";
import type { ArtifactTarget } from "../../../lib/pages/artifact-open";
import { chartViewport } from "../../../lib/pages/chart-viewport";
import { useArtifactImage } from "../../../lib/pages/use-artifact-image";
import { importChunk } from "../../../lib/platform/preload-recovery";
import { queryClient, useSave, useSpaceQueries } from "../../../lib/query/query";
import { rpc } from "../../../lib/query/rpc";
import { useBoundSpaceId, useSpaceRpc } from "../../../lib/query/space-rpc";
import type { ErrorDetails } from "../../../lib/query/user-error";
import { errorDetails, errorText } from "../../../lib/query/user-error";
import { useEventListener } from "../../../lib/use-event-listener";
import { useNearViewport } from "../../../lib/use-near-viewport";
import { CuratedAppConnectCard } from "./curated-app-connect-card";
import { galleryImageKey, ImageLightbox, useOpenImage } from "./image-gallery";

export function ChoiceCard({
  botId,
  block,
  onBotChanged,
}: {
  botId: string;
  block: Extract<MessageBlock, { kind: "choice" }>;
  onBotChanged: () => Promise<void>;
}) {
  const { t } = useLingui();
  const [locallyDismissed, setLocallyDismissed] = useState(false);
  const dismissed = locallyDismissed || block.answerId === "_dismissed";
  const answer = useSave({
    save: (input: { optionId: string } | { dismiss: true }, rpc) =>
      "optionId" in input
        ? rpc.onboarding.choose({ botId, optionId: input.optionId })
        : rpc.onboarding.dismissFocus({ botId }),
    // An answered card takes no second answer; the thread brings the answer back.
    closesScreen: true,
    onSaved: async (_saved, input) => {
      if ("optionId" in input) return onBotChanged();
      setLocallyDismissed(true);
      void onBotChanged().catch(() => undefined);
    },
  });
  const pending = answer.pending;
  const error = answer.error
    ? errorText(
        answer.error,
        answer.input && "optionId" in answer.input
          ? t`Could not save this choice`
          : t`Could not dismiss`,
      )
    : null;

  if (dismissed) return null;

  return (
    <div className="flex justify-start">
      <BuiCard className="relative w-[420px] max-w-full px-[18px] py-[14px]">
        {!block.answerId ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t`Dismiss`}
            disabled={pending}
            onClick={() => answer.run({ dismiss: true })}
            className="absolute end-2 top-2 text-muted-foreground"
          >
            <X size={16} />
          </Button>
        ) : null}
        <div className="pe-8 text-body-lg text-foreground/90">
          <OnboardingFocusQuestion question={block.question} />
        </div>
        {block.subtitle ? (
          <div className="mt-0.5 text-body-sm text-foreground/75">{block.subtitle}</div>
        ) : null}
        <div className="mt-2.5 space-y-0.5">
          {block.options.map((option) => (
            <OptionRow
              key={option.id}
              letter={option.letter}
              selected={block.answerId ? block.answerId === option.id : undefined}
              disabled={Boolean(block.answerId) || pending}
              onClick={() => answer.run({ optionId: option.id })}
            >
              <OnboardingFocusOptionLabel
                id={option.id}
                label={option.label}
                question={block.question}
              />
            </OptionRow>
          ))}
        </div>
        {error ? <p className="mt-2 text-label text-destructive">{error}</p> : null}
      </BuiCard>
    </div>
  );
}

const FOCUS_QUESTION = "What do you want me on first?";

/** First-run Chief focus card: API stores English; UI locale catalogs translate it. */
function OnboardingFocusQuestion({ question }: { question: string }) {
  if (question === FOCUS_QUESTION) {
    return <Trans>What do you want me on first?</Trans>;
  }
  return question;
}

function OnboardingFocusOptionLabel({
  id,
  label,
  question,
}: {
  id: string;
  label: string;
  question: string;
}) {
  if (question !== FOCUS_QUESTION) return label;
  switch (id) {
    case "day":
      return <Trans>Day-to-day work</Trans>;
    case "inbox":
      return <Trans>Inbox & email</Trans>;
    case "research":
      return <Trans>Research & writing</Trans>;
    case "everything":
      return <Trans>A bit of everything</Trans>;
    default:
      return label;
  }
}

export function AppConnectCard({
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
  if (
    block.connectorId === CURATED_MCP_CONNECTOR_ID ||
    block.connectorId === CURATED_CLI_CONNECTOR_ID
  ) {
    return (
      <CuratedAppConnectCard
        botId={botId}
        threadId={threadId}
        messageId={messageId}
        block={block}
      />
    );
  }
  return (
    <ManagedAppConnectCard botId={botId} threadId={threadId} messageId={messageId} block={block} />
  );
}

function ManagedAppConnectCard({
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
  const { t } = useLingui();
  const [busy, setBusy] = useState(false);
  const [localStatus, setLocalStatus] = useState<"pending" | "connected">(block.status);
  const [error, setError] = useState<string | null>(null);
  const connectionAttempt = useRef<AbortController | null>(null);
  const readOnReturn = useRef<(() => void) | null>(null);
  const queries = useSpaceQueries();
  const connections = useQuery(
    queries.connections.list.queryOptions({ enabled: Boolean(block.organizationConnectionId) }),
    queryClient,
  ).data;
  const { canAuthorize, status } = appConnectState(block, connections, localStatus);
  useEffect(() => () => connectionAttempt.current?.abort(), []);
  useEventListener(window, "focus", () => readOnReturn.current?.());

  async function authorize() {
    if (!canAuthorize) return;
    connectionAttempt.current?.abort();
    const controller = new AbortController();
    connectionAttempt.current = controller;
    setBusy(true);
    setError(null);
    try {
      const request = appConnectRequest(block);
      const started =
        request.procedure === "connections/reconnectOrganization"
          ? await rpc.connections.reconnectOrganization(request.input)
          : await rpc.connections.begin(request.input);
      if (started.authorizationUrl) {
        window.open(started.authorizationUrl, "odb-app-connect", "popup,width=560,height=720");
      }
      const result = await waitForSignIn(
        started.connectionId,
        (input) => rpc.connections.complete(input, { signal: controller.signal }),
        {
          signal: controller.signal,
          onSlow: () => setBusy(false),
          whenBack: (read) => {
            readOnReturn.current = read;
            return () => {
              if (readOnReturn.current === read) readOnReturn.current = null;
            };
          },
        },
      );
      if (result.status === "connected") {
        setLocalStatus("connected");
        await rpc.onboarding
          .appConnected(appConnectedInput(botId, threadId, block, messageId))
          .catch(() => undefined);
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setError(errorText(error, t`Could not authorize this app`));
      }
    } finally {
      if (connectionAttempt.current === controller) {
        connectionAttempt.current = null;
        setBusy(false);
      }
    }
  }
  const statusLabel =
    status === "connected" ? t`Connected` : busy ? t`Awaiting browser sign-in` : t`Not connected`;

  return (
    <BuiCard
      role="group"
      aria-label={t`${block.name} connection`}
      className="w-full max-w-[440px] p-4 shadow-[0_10px_28px_rgba(20,21,24,0.05),0_1px_2px_rgba(20,21,24,0.03)]"
    >
      <div className="flex items-start gap-3">
        {block.logo ? (
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-border/70 bg-card dark:bg-favicon-plate">
            <img src={block.logo} alt="" className="h-5.5 w-5.5 object-contain" />
          </span>
        ) : (
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-border/70 bg-card text-body-lg font-medium text-foreground">
            {Array.from(block.name)[0]?.toUpperCase()}
          </span>
        )}

        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-body-lg font-semibold leading-tight text-foreground">
                  {block.name}
                </span>
                <span className="font-mono text-label text-muted-foreground">
                  {block.organizationConnectionId ? t`Org` : "OAuth"}
                </span>
              </div>

              <div role="status" className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={cn(
                    "h-1.5 w-1.5 shrink-0 rounded-full",
                    status === "connected"
                      ? "bg-success"
                      : busy
                        ? "bg-warning motion-safe:animate-pulse"
                        : "bg-muted-foreground/45",
                  )}
                />
                <span className="text-label text-muted-foreground">{statusLabel}</span>
              </div>
            </div>

            {status === "connected" ? null : canAuthorize ? (
              <Button size="sm" shape="pill" disabled={busy} onClick={() => void authorize()}>
                {busy ? t`Waiting…` : block.organizationConnectionId ? t`Reconnect` : t`Connect`}
              </Button>
            ) : (
              <span className="whitespace-nowrap text-body-sm text-muted-foreground">
                <Trans>Needs sign-in</Trans>
              </span>
            )}
          </div>

          {block.organizationConnectionId ? (
            <p className="text-body-sm leading-relaxed text-muted-foreground">
              <Trans>Organization</Trans>
            </p>
          ) : block.description ? (
            <p className="text-body-sm leading-relaxed text-muted-foreground">
              {block.description}
            </p>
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

function ChartCanvas({
  spec,
  data,
  width,
  height,
}: {
  spec: Record<string, unknown>;
  data: unknown[];
  width: number;
  height?: number;
}) {
  const { t } = useLingui();
  const ref = useRef<HTMLDivElement>(null);
  const linkDialog = useLinkPrompt(ref);
  const [error, setError] = useState<string | null>(null);
  const [meta, setMeta] = useState<{
    title?: string;
    swatches: { label: string; color: string }[];
  }>({ swatches: [] });
  useEffect(() => {
    let cancelled = false;
    // Plot loads lazily so threads without charts never pay for the library.
    void (async () => {
      try {
        const { buildPlotParts } = await importChunk(() => import("@opendesignbot/core/plot"));
        if (cancelled || !ref.current) return;
        // Hover inspection by default: give the first mark a tooltip unless
        // the spec already asks for one somewhere.
        const marks = Array.isArray((spec as { marks?: unknown[] }).marks)
          ? ((spec as { marks: { options?: Record<string, unknown> }[] }).marks ?? [])
          : [];
        const hasTip = marks.some((mark) => mark.options && "tip" in mark.options);
        const liveSpec = hasTip
          ? spec
          : {
              ...spec,
              marks: marks.map((mark, index) =>
                index === 0 ? { ...mark, options: { ...(mark.options ?? {}), tip: true } } : mark,
              ),
            };
        const parts = buildPlotParts(liveSpec as never, data, document, { width, height });
        setMeta({ title: parts.title, swatches: parts.swatches });
        setError(null);
        ref.current.replaceChildren(parts.plotted);
      } catch (err) {
        if (!cancelled) setError(errorText(err, t`Could not render chart`));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [spec, data, width, height, t]);
  if (error)
    return (
      <div className="text-body-sm text-destructive">
        <Trans>Chart failed to render: {error}</Trans>
      </div>
    );
  return (
    <div className="text-foreground/75">
      {meta.title ? (
        <div className="mb-1 text-body-lg font-semibold text-foreground">{meta.title}</div>
      ) : null}
      {meta.swatches.length > 0 ? (
        <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1">
          {meta.swatches.map((swatch) => (
            <span
              key={swatch.label}
              className="flex items-center gap-1.5 text-label text-muted-foreground"
            >
              {/* Series colours are data-driven and intentionally distinct. */}
              <span
                className="h-[10px] w-[10px] rounded-[3px]"
                style={{ background: swatch.color }}
              />
              {swatch.label}
            </span>
          ))}
        </div>
      ) : null}
      <div ref={ref} className="overflow-hidden [contain:paint] [&_svg]:max-w-full" />
      {linkDialog}
    </div>
  );
}

type McpApprovalState = "pending" | "connecting" | "connected" | "dismissed";

/** Approval card for an agent-created MCP server: the user completes browser
 * OAuth (or confirms no authorization is needed) without leaving the chat.
 * The decision persists on the block, so the card keeps showing it after the
 * thread remounts. */
export function McpApprovalCard({
  botId,
  threadId,
  messageId,
  block,
}: {
  botId: string | undefined;
  threadId: string | undefined;
  messageId?: string;
  block: Extract<MessageBlock, { kind: "mcp_approval" }>;
}) {
  const { t } = useLingui();
  const client = useSpaceRpc();
  const spaceId = useBoundSpaceId();
  const { name, serverId, transport, endpoint, needsOAuth, status: savedStatus } = block;
  const [localStatus, setLocalStatus] = useState<McpApprovalState>("pending");
  const [error, setError] = useState<ErrorDetails | null>(null);
  const [busy, setBusy] = useState(false);
  // A removal repaints the block to pending. Drop an in-session connected
  // override so the card does not keep the old decision.
  useEffect(() => {
    if (savedStatus === "connected" || savedStatus === "dismissed") return;
    setLocalStatus((current) =>
      current === "connected" || current === "dismissed" ? "pending" : current,
    );
  }, [savedStatus]);
  // Blocks saved before the status field existed have none and count as pending.
  const state =
    savedStatus === "connected" || savedStatus === "dismissed" ? savedStatus : localStatus;

  async function authorize() {
    if (!botId || busy) {
      if (!botId) setError(errorDetails(t`This server cannot be assigned without a bot.`));
      return;
    }
    setBusy(true);
    setLocalStatus("connecting");
    setError(null);
    try {
      if (needsOAuth) {
        const result = await connectMcpOauth(
          serverId,
          spaceId,
          threadId && messageId ? { botId, threadId, messageId } : undefined,
        );
        if (result === "cancelled") {
          setLocalStatus("pending");
          return;
        }
      }
      await client.mcp.assignments.approve({ botId, serverId, threadId, messageId });
      setLocalStatus("connected");
    } catch (err) {
      setError(errorDetails(err, t`Could not approve this server`));
      setLocalStatus("pending");
    } finally {
      setBusy(false);
    }
  }

  async function dismiss() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (botId) {
        await client.mcp.assignments.dismiss({ botId, serverId, threadId, messageId });
      }
      setLocalStatus("dismissed");
    } catch (err) {
      setLocalStatus("pending");
      setError(errorDetails(err, t`Could not dismiss this server`));
    } finally {
      setBusy(false);
    }
  }

  const summary = endpoint ?? `stdio (${transport})`;
  return (
    <BuiCard data-testid="mcp-approval-card" className="w-full min-w-0 max-w-xl p-4">
      <div className="flex items-center gap-2">
        <span className="grid h-7 w-7 place-items-center rounded-lg bg-muted text-label text-foreground">
          M
        </span>
        <span className="text-body-lg font-medium text-foreground">
          <Trans>Connect MCP server “{name}”</Trans>
        </span>
      </div>
      <p className="mt-1.5 truncate text-label text-muted-foreground">{summary}</p>
      {state === "pending" || state === "connecting" ? (
        <>
          <p className="mt-2 text-body-sm leading-[1.5] text-foreground/75">
            {needsOAuth
              ? t`Authorize this server so agents can use its tools. A popup opens.`
              : t`Approve this server to let your agent use its tools.`}
          </p>
          {error ? (
            <div className="mt-2">
              <ErrorNotice error={error} />
            </div>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button disabled={state !== "pending" || busy} onClick={() => void authorize()}>
              {state === "connecting" ? t`Connecting…` : needsOAuth ? t`Authorize` : t`Approve`}
            </Button>
            <Button
              variant="secondary"
              disabled={state !== "pending" || busy}
              onClick={() => void dismiss()}
            >
              <Trans>Not now</Trans>
            </Button>
          </div>
        </>
      ) : null}
      {state === "connected" ? (
        <div className="mt-3">
          <SuccessPop label={t`Connected`} />
        </div>
      ) : null}
      {state === "dismissed" ? (
        <p className="mt-2 text-body-sm text-muted-foreground">
          <Trans>Dismissed. Reconnect anytime from MCP settings.</Trans>
        </p>
      ) : null}
    </BuiCard>
  );
}

export function ChartBlockView({
  name,
  spec,
  data,
}: {
  name: string;
  spec: Record<string, unknown>;
  data: unknown[];
}) {
  const { t } = useLingui();
  const sendToCanvas = useSendToCanvas();
  const chartBoxRef = useRef<HTMLDivElement>(null);
  const [sending, setSending] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [viewport, setViewport] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  const measureViewport = () =>
    setViewport({ width: window.innerWidth, height: window.innerHeight });
  useEffect(() => {
    if (expanded) measureViewport();
  }, [expanded]);
  useEventListener(expanded ? window : null, "resize", measureViewport);
  const expandedViewport = chartViewport(viewport.width, viewport.height);
  const handleSendToCanvas = async () => {
    if (!sendToCanvas || sending) return;
    setSending(true);
    try {
      const svgEl = chartBoxRef.current?.querySelector("svg");
      const svg = svgEl ? new XMLSerializer().serializeToString(svgEl) : undefined;
      await sendToCanvas({
        kind: "chart",
        title: name,
        ...(svg ? { svg } : {}),
        spec,
        data,
      });
    } finally {
      setSending(false);
    }
  };
  return (
    <>
      <div
        ref={chartBoxRef}
        className="group relative w-[552px] max-w-full rounded-2xl bg-muted p-4"
      >
        <ChartCanvas spec={spec} data={data} width={520} />
        <div className="absolute end-3 top-3 flex items-center gap-1.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          {sendToCanvas ? (
            <Button
              variant="outline"
              size="xs"
              disabled={sending}
              data-testid="chart-send-to-canvas-btn"
              onClick={() => void handleSendToCanvas()}
            >
              {sending ? t`Sending…` : t`Send to canvas`}
            </Button>
          ) : null}
          <Button variant="outline" size="xs" onClick={() => setExpanded(true)}>
            <Trans>Expand</Trans>
          </Button>
        </div>
      </div>
      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent
          showCloseButton={false}
          className="max-h-[92vh] w-[min(1320px,94vw)] max-w-none overflow-auto p-8 sm:max-w-none"
        >
          <div className="flex items-center justify-between">
            <DialogTitle className="text-body-sm font-normal text-muted-foreground">
              {name}
            </DialogTitle>
            <DialogClose
              aria-label={t`Close chart`}
              render={<Button variant="ghost" size="icon-sm" />}
            >
              <X />
            </DialogClose>
          </div>
          <ChartCanvas
            spec={spec}
            data={data}
            width={expandedViewport.width}
            height={expandedViewport.height}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

export function ArtifactImage({
  target,
  artifactId,
  name,
  role = "bot",
}: {
  target: ArtifactTarget;
  artifactId: string;
  name: string;
  role?: "user" | "bot" | undefined;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const visible = useNearViewport(container);
  const src = useArtifactImage(target, artifactId, visible);
  const openImage = useOpenImage();
  const locateChatArtifact = useLocateChatArtifact();

  return (
    <div ref={container} className="group relative">
      {src ? (
        <button
          type="button"
          onClick={() => {
            if (openImage) openImage({ artifactId, name, target });
            else setOpen(true);
          }}
          className="max-w-[240px] overflow-hidden rounded-2xl"
        >
          <img src={src} alt={name} className="max-h-48 w-full object-cover" />
        </button>
      ) : (
        <div className="rounded-2xl bg-muted px-4 py-3 text-body text-muted-foreground">{name}</div>
      )}
      {src && locateChatArtifact ? (
        <div className="pointer-events-none absolute end-2 top-2 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100">
          <IconTooltip label={t`Locate on canvas`}>
            <Button
              type="button"
              variant="secondary"
              size="icon"
              aria-label={t`Locate on canvas`}
              onClick={(event) => {
                event.stopPropagation();
                void locateChatArtifact({
                  cardId: chatImageCardId(artifactId),
                  artifactId,
                  kind: "image",
                  name,
                  zone: role === "user" ? "moodboard" : "creation",
                  artifactTarget: target,
                });
              }}
              className="pointer-events-auto size-7 rounded-full border border-white/80 bg-background/90 text-foreground shadow-sm backdrop-blur-sm hover:bg-card dark:border-border"
            >
              <LocateFixed className="size-3.5" />
            </Button>
          </IconTooltip>
        </div>
      ) : null}
      {src && open && !openImage ? (
        <ImageLightbox
          images={[{ artifactId, name, target }]}
          selectedKey={galleryImageKey({ artifactId, name, target })}
          onSelect={() => undefined}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}
