import { t as coreT } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import type { Bot } from "@opendesignbot/contracts";
import {
  BOT_DESCRIPTION_MAX_LENGTH,
  GROK_BOT_EXPORT_PATH,
  ODB_BOT_EXPORT_PATH,
} from "@opendesignbot/contracts";
import type { AgentImportAssistant } from "@opendesignbot/core";
import {
  AGENT_IMPORT_ASSISTANTS,
  AGENT_IMPORT_PROMPT,
  agentImportSelection,
  GROK_BOT_EXPORT_PROMPT,
  grokBotExportJson,
} from "@opendesignbot/core";
import { Button, CopyTextFallback, Spinner, Textarea, useCopyText } from "@opendesignbot/ui-web";
import { ArrowLeft, Check, ChevronRight, Copy, Sparkles, X } from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useId, useMemo, useState } from "react";
import { useSpaceRpc } from "../../../lib/query/space-rpc";
import { useEventListener } from "../../../lib/use-event-listener";
import { AgentImportPlanReview } from "./agent-import-plan";
import { BotExportPicker } from "./bot-export-picker";
import { useAgentImportSource } from "./use-agent-import-source";

/**
 * What the import comes from: a named assistant, a bot's Export from another Open DesignBot server or
 * account, or any other assistant that can answer a prompt.
 */
type Origin = AgentImportAssistant["id"] | "odb" | "another";

/** Official brand icons for each supported agent import origin. */
function AgentOriginIcon({ origin }: { origin: Origin }) {
  switch (origin) {
    case "grok_bot":
      return (
        <span
          aria-hidden
          className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#141518] text-white shadow-xs dark:bg-white dark:text-[#141518]"
        >
          {/* Official xAI Grok mark (@lobehub/icons-static-svg) */}
          <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" fillRule="evenodd">
            <path d="M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815" />
          </svg>
        </span>
      );
    case "hermes":
      return (
        <span
          aria-hidden
          className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-xl bg-white ring-1 ring-border/70 dark:bg-white/95"
        >
          <img
            src="/agent-import-icons/hermes.svg"
            alt=""
            className="size-7 object-contain"
            draggable={false}
          />
        </span>
      );
    case "openclaw":
      return (
        <span
          aria-hidden
          className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-xl bg-[#FFF5F5] ring-1 ring-[#E5484D]/20 dark:bg-[#2A1517]"
        >
          <img
            src="/agent-import-icons/openclaw.svg"
            alt=""
            className="size-7 object-contain"
            draggable={false}
          />
        </span>
      );
    case "odb":
      return (
        <img
          src="/favicon.png"
          alt=""
          aria-hidden
          className="size-10 shrink-0 rounded-xl border border-border/70 bg-card object-cover shadow-xs"
          draggable={false}
        />
      );
    case "another":
      return (
        <span
          aria-hidden
          className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary text-foreground ring-1 ring-border/80"
        >
          <Sparkles size={18} strokeWidth={1.75} />
        </span>
      );
  }
}

function originSubtitle(origin: Origin): string {
  switch (origin) {
    case "grok_bot":
      return coreT`Copy a prompt to migrate a Grok bot`;
    case "hermes":
      return coreT`Import ~/.hermes directory or backup`;
    case "openclaw":
      return coreT`Import ~/.openclaw directory or backup`;
    case "odb":
      return coreT`Import an exported Open DesignBot file`;
    case "another":
      return coreT`ChatGPT, Claude, or any other assistant`;
  }
}

function OriginCard({
  origin,
  name,
  onClick,
}: {
  origin: Origin;
  name: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex min-w-0 items-center gap-3.5 rounded-2xl border border-border/70 bg-card px-4 py-3.5 text-start transition-all duration-150 outline-none hover:border-foreground/20 hover:bg-secondary/50 focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <AgentOriginIcon origin={origin} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body font-semibold text-foreground">{name}</span>
        <span className="mt-0.5 block truncate text-label text-muted-foreground">
          {originSubtitle(origin)}
        </span>
      </span>
      <ChevronRight
        size={15}
        className="shrink-0 text-muted-foreground/50 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-foreground"
      />
    </button>
  );
}

/**
 * An assistant with no export: copy a prompt to send it, then paste its reply or choose the
 * file it made. The reply is held by the form so it survives a trip to the preview and back.
 */
function PromptReplySteps({
  testId,
  fileTestId,
  send,
  prompt,
  reply,
  onReplyChange,
  accept,
  multiple = false,
  busy,
  locked = false,
  onContinue,
  onFiles,
  onCancelRead,
  children,
}: {
  testId: string;
  fileTestId: string;
  send: ReactNode;
  prompt: string;
  reply: string;
  onReplyChange: (reply: string) => void;
  accept: string;
  multiple?: boolean;
  busy: boolean;
  /** While bots are being created from this reply, it cannot change under them. */
  locked?: boolean;
  onContinue: () => void;
  onFiles: (files: FileList | null) => void;
  onCancelRead: () => void;
  children?: ReactNode;
}) {
  const { t } = useLingui();
  const replyId = useId();
  const [fileInput, setFileInput] = useState<HTMLInputElement | null>(null);
  useEventListener(fileInput, "cancel", onCancelRead);
  // Unmounted while the preview is open, so a copy that fails then never greets the return.
  const [copied, copy, copyFailed, resetCopy] = useCopyText();
  return (
    <section data-testid={testId}>
      <ol className="list-decimal space-y-5 ps-5 text-body text-foreground">
        <li>
          <p>{send}</p>
          {/* The start of the prompt, so it is plain what is being sent; Copy takes all of it. */}
          <div className="relative mt-2 rounded-lg border border-border/60 bg-background">
            <p
              data-testid="agent-import-prompt"
              className="h-24 overflow-hidden whitespace-pre-wrap px-3 py-2 pe-11 text-body-sm text-muted-foreground mask-b-from-40%"
            >
              {prompt}
            </p>
            <Button
              variant="ghost"
              size="icon-sm"
              className="absolute end-1.5 top-1.5"
              aria-label={copied ? t`Copied` : t`Copy prompt`}
              onClick={() => copy(prompt)}
            >
              {copied ? <Check size={16} /> : <Copy size={16} />}
            </Button>
          </div>
          <CopyTextFallback
            open={copyFailed}
            onOpenChange={resetCopy}
            text={prompt}
            label={t`Copy prompt`}
          />
        </li>
        <li>
          <div className="flex items-center justify-between gap-3">
            <label htmlFor={replyId}>
              <Trans>Paste the reply</Trans>
            </label>
            {/* The other way to hand the reply over, so it sits with the box it replaces. */}
            <Button
              variant="ghost"
              size="sm"
              className="-me-2 text-muted-foreground"
              disabled={busy}
              onClick={() => fileInput?.click()}
            >
              <Trans>Choose file</Trans>
            </Button>
          </div>
          <Textarea
            id={replyId}
            value={reply}
            onChange={(event) => onReplyChange(event.target.value)}
            readOnly={locked}
            rows={6}
            className="mt-2 max-h-64"
          />
          <input
            ref={setFileInput}
            type="file"
            multiple={multiple}
            accept={accept}
            data-testid={fileTestId}
            className="hidden"
            onChange={(event) => {
              onFiles(event.target.files);
              event.target.value = "";
            }}
          />
          <div className="mt-3 flex items-center gap-2">
            <Button disabled={!reply.trim() || busy} onClick={onContinue}>
              <Trans>Continue</Trans>
            </Button>
            {busy ? <Reading /> : null}
          </div>
          {children}
        </li>
      </ol>
    </section>
  );
}

function Reading() {
  const { t } = useLingui();
  return <Spinner className="size-4 text-muted-foreground" aria-label={t`Loading…`} />;
}

/**
 * Import an agent, one step at a time: where it comes from, its files or reply, then what
 * would be imported.
 */
export function AgentImportForm({
  onClose,
  onCreated,
  onCreatingChange,
}: {
  onClose: () => void;
  onCreated: (bot: Bot) => void;
  /** Told while the bot is being created, when leaving would lose track of it. */
  onCreatingChange?: (creating: boolean) => void;
}) {
  const { t } = useLingui();
  const ids = useId();
  const [origin, setOrigin] = useState<Origin | null>(null);
  const [folderInput, setFolderInput] = useState<HTMLInputElement | null>(null);
  const rpc = useSpaceRpc();
  const source = useAgentImportSource();
  const {
    files,
    includeSecrets,
    skillFiles,
    importKey,
    plan,
    setPlan,
    unchecked,
    destinations,
    name,
    description,
    busy,
    setBusy,
    error,
    setError,
    failure,
    pickFolder,
    pickArchive,
    previewDocument,
    pickDocument,
    grokBots,
    previewGrokReply,
    previewExport,
    pickGrokFiles,
    odbBots,
    pickOdbFiles,
    exportBatch,
    setExportBatch,
    exportKeys,
    cancelRead,
    stopReading,
    modelUsable,
    ready,
  } = source;
  const [archiveInput, setArchiveInput] = useState<HTMLInputElement | null>(null);
  const [odbInput, setOdbInput] = useState<HTMLInputElement | null>(null);
  useEventListener(folderInput, "cancel", stopReading);
  useEventListener(archiveInput, "cancel", stopReading);
  const grokRows = useMemo(
    () =>
      grokBots.map((bot) => {
        const content = grokBotExportJson(bot);
        return { id: content, name: bot.name, content };
      }),
    [grokBots],
  );
  const folderRef = useCallback((node: HTMLInputElement | null) => {
    node?.setAttribute("webkitdirectory", "");
    setFolderInput(node);
  }, []);
  const [reply, setReply] = useState("");
  const [grokReply, setGrokReply] = useState("");
  const [creating, setCreatingState] = useState(false);
  // The Open DesignBot export row a review was opened from.
  const [reviewed, setReviewed] = useState<string | null>(null);
  function setCreating(next: boolean) {
    setCreatingState(next);
    onCreatingChange?.(next);
  }
  const assistant = AGENT_IMPORT_ASSISTANTS.find((item) => item.id === origin);
  const assistantName = assistant?.name;

  async function create() {
    if (!plan || !ready || busy) return;
    setError(null);
    setCreating(true);
    setBusy(true);
    try {
      const bot = await rpc.bots.importCreate({
        importKey: importKey.current ?? undefined,
        files,
        includeSecrets,
        skillFiles,
        name: name.trim(),
        // The review has no field for it, so an over-long suggestion is cut, never refused.
        description: description.trim().slice(0, BOT_DESCRIPTION_MAX_LENGTH),
        computerMode: "team",
        selection: agentImportSelection(plan, { unchecked, destinations, modelUsable }),
      });
      // Keep the list visible while it has any outstanding imports or refusals.
      const left = odbBots.some(({ id }) => id !== reviewed && !exportBatch.created.has(id));
      if (origin === "odb" && reviewed && left && odbBots.some((row) => row.id === reviewed)) {
        setExportBatch((current) => {
          // Created now, so whatever kept it out of the batch no longer holds.
          const reasons = new Map(current.reasons);
          reasons.delete(reviewed);
          return { ...current, created: new Map(current.created).set(reviewed, bot), reasons };
        });
        setPlan(null);
        setCreating(false);
        setBusy(false);
      } else onCreated(bot);
    } catch (err) {
      failure(err, t`Could not create bot`);
      setCreating(false);
      setBusy(false);
    }
  }

  function back() {
    setError(null);
    // From one Bot's review, back to the Bots its export listed.
    if (plan) {
      cancelRead();
      setPlan(null);
    } else {
      stopReading();
      setOrigin(null);
    }
  }

  function step() {
    if (plan) return <AgentImportPlanReview ids={ids} plan={plan} source={source} />;
    if (!origin)
      return (
        <div data-testid="agent-import-choose" className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {AGENT_IMPORT_ASSISTANTS.map((item) => (
            <OriginCard
              key={item.id}
              origin={item.id}
              name={item.name}
              onClick={() => setOrigin(item.id)}
            />
          ))}
          <OriginCard origin="odb" name="Open DesignBot" onClick={() => setOrigin("odb")} />
          <OriginCard
            origin="another"
            name={t`Another assistant`}
            onClick={() => setOrigin("another")}
          />
        </div>
      );
    if (assistant?.home) {
      const { home } = assistant;
      return (
        <section data-testid="agent-import-files">
          <p className="text-body text-foreground">
            <Trans>Choose your {home} folder, or a backup of it.</Trans>
          </p>
          <input
            ref={folderRef}
            type="file"
            data-testid="agent-import-folder"
            className="hidden"
            onChange={(event) => {
              void pickFolder(event.target.files);
              event.target.value = "";
            }}
          />
          <input
            ref={setArchiveInput}
            type="file"
            accept=".zip,.tar.gz,.tgz,application/zip,application/gzip"
            data-testid="agent-import-archive"
            className="hidden"
            onChange={(event) => {
              void pickArchive(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
          <div className="mt-3 flex items-center gap-2">
            <Button disabled={busy} onClick={() => folderInput?.click()}>
              <Trans>Choose folder</Trans>
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => archiveInput?.click()}>
              <Trans>Choose backup</Trans>
            </Button>
            {busy ? <Reading /> : null}
          </div>
        </section>
      );
    }
    if (origin === "odb")
      return (
        <section data-testid="agent-import-odb">
          <input
            ref={setOdbInput}
            type="file"
            multiple
            accept=".json,application/json"
            data-testid="agent-import-odb-file"
            className="hidden"
            onChange={(event) => {
              void pickOdbFiles(event.target.files);
              event.target.value = "";
            }}
          />
          <div className="flex items-center gap-2">
            <Button
              variant={odbBots.length ? "outline" : "default"}
              disabled={busy || creating}
              onClick={() => odbInput?.click()}
            >
              <Trans>Choose bot exports</Trans>
            </Button>
            {busy ? <Reading /> : null}
          </div>
          {odbBots.length > 0 ? (
            <BotExportPicker
              bots={odbBots}
              path={ODB_BOT_EXPORT_PATH}
              batch={exportBatch}
              setBatch={setExportBatch}
              keys={exportKeys}
              busy={busy}
              onReview={(bot) => {
                setReviewed(bot.id);
                void previewExport(bot, ODB_BOT_EXPORT_PATH);
              }}
              onCreatingChange={setCreating}
              onImported={onCreated}
              onError={(err) => failure(err, t`Could not create bots`)}
            />
          ) : null}
        </section>
      );
    if (origin === "another")
      return (
        <PromptReplySteps
          testId="agent-import-another"
          fileTestId="agent-import-document"
          send={<Trans>Send this prompt to your assistant</Trans>}
          prompt={AGENT_IMPORT_PROMPT}
          reply={reply}
          onReplyChange={(reply) => {
            stopReading();
            setReply(reply);
          }}
          accept=".md,text/markdown"
          busy={busy}
          onContinue={() => void previewDocument(reply)}
          onFiles={(list) => void pickDocument(list)}
          onCancelRead={stopReading}
        />
      );
    return (
      <PromptReplySteps
        testId="agent-import-grok"
        fileTestId="agent-import-grok-file"
        send={<Trans>Send this prompt to {assistantName}</Trans>}
        prompt={GROK_BOT_EXPORT_PROMPT}
        reply={grokReply}
        onReplyChange={(reply) => {
          stopReading();
          setGrokReply(reply);
        }}
        accept=".json,.md,.txt,.zip,application/json,text/plain,text/markdown,application/zip"
        multiple
        busy={busy || creating}
        locked={creating}
        onContinue={() => void previewGrokReply(grokReply)}
        onFiles={(list) => void pickGrokFiles(list)}
        onCancelRead={stopReading}
      >
        {grokBots.length > 1 ? (
          <BotExportPicker
            bots={grokRows}
            path={GROK_BOT_EXPORT_PATH}
            batch={exportBatch}
            setBatch={setExportBatch}
            keys={exportKeys}
            busy={busy}
            onReview={(bot) => void previewExport(bot, GROK_BOT_EXPORT_PATH)}
            onCreatingChange={setCreating}
            onImported={onCreated}
            onError={(err) => failure(err, t`Could not create bots`)}
          />
        ) : null}
      </PromptReplySteps>
    );
  }

  return (
    <div data-testid="agent-import" className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-start gap-2 px-6 pt-6 pb-4">
        {origin ? (
          <Button
            variant="ghost"
            size="icon-sm"
            className="-ms-2 mt-0.5 rounded-full"
            aria-label={t`Back`}
            disabled={creating}
            onClick={back}
          >
            <ArrowLeft size={16} />
          </Button>
        ) : null}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-heading3 leading-6 font-semibold tracking-[-0.015em] text-foreground">
            {origin === "another" ? (
              <Trans>Another assistant</Trans>
            ) : origin === "odb" ? (
              "Open DesignBot"
            ) : (
              (assistantName ?? <Trans>Import an agent</Trans>)
            )}
          </h2>
          {!origin ? (
            <p className="mt-1 text-body-sm leading-5 text-muted-foreground">
              {t`Choose a source tool to migrate your agent's persona, instructions, and memory.`}
            </p>
          ) : null}
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          className="-me-1.5 rounded-full"
          aria-label={t`Close`}
          disabled={creating}
          onClick={() => {
            stopReading();
            onClose();
          }}
        >
          <X size={16} />
        </Button>
      </div>
      <div className="rk-scroll min-h-0 flex-1 overflow-y-auto px-6 pb-6">
        {error ? (
          <p
            role="alert"
            data-testid="agent-import-error"
            className="mb-3 text-body-sm text-destructive"
          >
            {error}
          </p>
        ) : null}
        {step()}
      </div>
      {plan ? (
        <div className="flex justify-end border-t border-border/60 px-6 py-4">
          <Button disabled={!ready || busy} onClick={() => void create()}>
            {busy ? <Trans>Creating…</Trans> : <Trans>Create</Trans>}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
