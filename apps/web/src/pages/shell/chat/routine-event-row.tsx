import { useLingui } from "@lingui/react/macro";
import { emitLoomCanvasEvent } from "@loom/canvas-workbench/events";
import { useTimeout } from "@opendesignbot/chat-ui/hooks";
import type { MessageBlock, Routine } from "@opendesignbot/contracts";
import { isIdentityConfirmationRequired } from "@opendesignbot/contracts";
import { Button, OptionSelect } from "@opendesignbot/ui-web";
import { CalendarClock, Clock, KeyRound } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { useIdentityConfirmation } from "../../../components/account/ConfirmIdentityDialog";
import { REVEAL_MS } from "../../../components/vault/VaultItemDetail";
import type { createSpaceRpc } from "../../../lib/query/rpc";
import { errorCode, errorText } from "../../../lib/query/user-error";
import { appBotInboundUrl, useInboundOrigin } from "../../../lib/routines/inbound-url";
import {
  buildCronFromConfig,
  formatRoutineSchedule,
  getWeekdayChipOptions,
  parseConfigFromRoutine,
  resolveViewerTimeZone,
  toDateKey,
} from "../../../lib/routines/schedule-calendar";
import { InboundKeyRows } from "../../routines/routine-editor/trigger-cards";

type RoutineEventBlock = Extract<MessageBlock, { kind: "routine_event" }>;

/** The one-line chat row for a routine that was created, changed, switched on or off, deleted or ended. */
export function RoutineEventRow({
  block,
  botId,
  rpc,
}: {
  block: RoutineEventBlock;
  /** The bot whose webhook key a webhook routine's row can show. */
  botId?: string;
  rpc?: ReturnType<typeof createSpaceRpc>;
}) {
  const { t } = useLingui();
  const name = block.name;
  const label = {
    created: t`Created routine "${name}"`,
    updated: t`Updated routine "${name}"`,
    enabled: t`Enabled routine "${name}"`,
    disabled: t`Disabled routine "${name}"`,
    deleted: t`Deleted routine "${name}"`,
    ended: t`Routine "${name}" ended`,
  }[block.change];
  const text = (
    <span dir="auto" className="min-w-0 break-words text-center">
      {label}
    </span>
  );
  const editableInChat =
    Boolean(botId && rpc && typeof rpc.routines?.list === "function") &&
    block.change !== "deleted" &&
    block.change !== "ended";

  return (
    <div
      data-testid="routine-event-row"
      data-change={block.change}
      className="flex flex-col items-center gap-1.5 py-0.5"
    >
      {block.webhook && botId && rpc ? (
        <WebhookKey botId={botId} rpc={rpc}>
          {text}
        </WebhookKey>
      ) : (
        <div className="flex max-w-full justify-center text-body text-muted-foreground">{text}</div>
      )}
      {editableInChat && botId && rpc ? (
        <InlineRoutineScheduleBar botId={botId} routineName={name} rpc={rpc} />
      ) : null}
    </div>
  );
}

function InlineRoutineScheduleBar({
  botId,
  routineName,
  rpc,
}: {
  botId: string;
  routineName: string;
  rpc: ReturnType<typeof createSpaceRpc>;
}) {
  const { t } = useLingui();
  const [routine, setRoutine] = useState<Routine | null>(null);
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState<"daily" | "weekdays" | "weekly">("daily");
  const [time, setTime] = useState("09:00");
  const [weekday, setWeekday] = useState(1);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const rpcRef = useRef(rpc);
  rpcRef.current = rpc;

  useEffect(() => {
    const listFn = rpcRef.current.routines?.list;
    if (typeof listFn !== "function") return;
    let cancelled = false;
    void listFn({ botId })
      .then((list) => {
        if (cancelled) return;
        const matched = list.find((item) => item.name === routineName) ?? null;
        setRoutine(matched);
        if (matched) {
          const tz = resolveViewerTimeZone(matched.timezone);
          const cfg = parseConfigFromRoutine(matched, toDateKey(new Date(), tz), tz);
          if (cfg.mode === "daily" || cfg.mode === "weekdays" || cfg.mode === "weekly") {
            setMode(cfg.mode);
            setTime(cfg.time);
            setWeekday(cfg.weekdays[0] ?? 1);
          } else {
            setTime(cfg.time);
          }
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [botId, routineName]);

  if (!routine || routine.crons.length === 0 || routine.watch) return null;

  async function handleSaveInline() {
    if (!routine || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const tz = resolveViewerTimeZone(routine.timezone);
      const base = parseConfigFromRoutine(routine, toDateKey(new Date(), tz), tz);
      const cron = buildCronFromConfig({
        ...base,
        mode,
        time,
        weekdays: [weekday],
      });
      const updated = await rpc.routines.update({
        routineId: routine.id,
        crons: [cron],
        timezone: routine.timezone,
      });
      setRoutine(updated);
      setEditing(false);
    } catch (err) {
      setSaveError(errorText(err, t`Failed to update schedule`));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className="inline-flex flex-wrap items-center justify-center gap-1.5 rounded-full border border-border/55 bg-card/85 px-2.5 py-0.5 text-caption text-muted-foreground shadow-2xs">
        <Clock className="size-3 shrink-0" aria-hidden="true" />
        <span className="font-mono">{formatRoutineSchedule(routine)}</span>
        {routine.editable !== false ? (
          <>
            <span aria-hidden="true" className="text-border">
              ·
            </span>
            <button
              type="button"
              onClick={() => {
                setSaveError(null);
                setEditing((prev) => !prev);
              }}
              className="font-medium text-primary hover:underline"
            >
              {editing ? t`Collapse` : t`Edit time`}
            </button>
          </>
        ) : null}
        <span aria-hidden="true" className="text-border">
          ·
        </span>
        <button
          type="button"
          onClick={() => emitLoomCanvasEvent("loom:open-routine", { routineId: routine.id })}
          className="inline-flex items-center gap-1 font-medium text-foreground/80 hover:text-foreground hover:underline"
        >
          <CalendarClock className="size-3" aria-hidden="true" />
          <span>{t`Calendar details`}</span>
        </button>
      </div>

      {editing ? (
        <div className="flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-border/60 bg-card px-3 py-2 text-caption shadow-md">
          <div className="inline-flex rounded-full border border-border/50 bg-muted/40 p-0.5">
            {(
              [
                { id: "daily", label: t`Daily` },
                { id: "weekdays", label: t`Weekdays` },
                { id: "weekly", label: t`Weekly` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                className={`rounded-full px-2 py-0.5 transition-colors ${
                  mode === opt.id
                    ? "bg-primary font-medium text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {mode === "weekly" ? (
            <OptionSelect
              aria-label={t`Select day of week`}
              size="sm"
              value={String(weekday)}
              options={getWeekdayChipOptions().map((opt) => ({
                value: String(opt.value),
                label: opt.label,
              }))}
              onValueChange={(next) => setWeekday(Number(next))}
              className="w-auto min-w-[78px]"
            />
          ) : null}
          <input
            aria-label={t`Run time`}
            type="time"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            className="h-7 rounded-full border border-border/55 bg-background px-2.5 font-mono text-caption text-foreground outline-none"
          />
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveInline()}
            className="rounded-full bg-primary px-3 py-1 font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {saving ? t`Saving…` : t`Save`}
          </button>
          {saveError ? <p className="w-full text-center text-destructive">{saveError}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The row's label with a key button that shows the bot's webhook URL and reads its key back, as
 * the routine editor does. The key hides again after a while.
 */
function WebhookKey({
  botId,
  rpc,
  children,
}: {
  botId: string;
  rpc: ReturnType<typeof createSpaceRpc>;
  children: ReactNode;
}) {
  const { t } = useLingui();
  const inboundOrigin = useInboundOrigin();
  const { withIdentityConfirmation, cancel, identityDialog } = useIdentityConfirmation();
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumped on hide, close and unmount, so a reveal still on its way never shows the key again.
  const attempt = useRef(0);
  // The attempt a reveal is running for, so a second tap waits on it instead of starting another.
  const revealing = useRef<number | null>(null);
  useTimeout(hide, secret ? REVEAL_MS : null, secret);
  useEffect(
    () => () => {
      attempt.current += 1;
    },
    [],
  );

  function hide() {
    attempt.current += 1;
    setSecret(null);
  }
  function toggle() {
    if (open) {
      hide();
      cancel();
      setError(null);
      setOpen(false);
      return;
    }
    setOpen(true);
    void reveal();
  }
  async function reveal() {
    if (revealing.current === attempt.current) return;
    const current = ++attempt.current;
    revealing.current = current;
    setError(null);
    try {
      // A reveal the person closed meanwhile asks for nothing: it ends before any prompt opens.
      const revealed = await withIdentityConfirmation(() =>
        rpc.bots.revealWebhookSecret({ botId }).catch((error: unknown) => {
          throw attempt.current === current ? error : new Error("closed");
        }),
      );
      if (attempt.current === current) setSecret(revealed.secret);
    } catch (caught) {
      // Closing the confirmation is a choice; the key stays hidden and can be asked for again.
      if (attempt.current !== current || isIdentityConfirmationRequired(caught)) return;
      setError(
        errorCode(caught) === "FORBIDDEN"
          ? t`Only the bot's creator can see its webhook key.`
          : errorText(caught, t`Could not show the webhook key`),
      );
    } finally {
      if (revealing.current === current) revealing.current = null;
    }
  }

  return (
    <>
      <div className="flex max-w-full items-center justify-center gap-1 text-body text-muted-foreground">
        {children}
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={open ? t`Hide webhook key` : t`Show webhook key`}
          aria-expanded={open}
          onClick={toggle}
          className="text-muted-foreground"
        >
          <KeyRound />
        </Button>
      </div>
      {open ? (
        <div className="w-full max-w-md">
          <InboundKeyRows
            kind="webhook"
            path={appBotInboundUrl(inboundOrigin, botId, "webhook")}
            secret={secret}
            onReveal={() => void reveal()}
            onHide={hide}
          />
          {error ? (
            <p role="alert" className="mt-1.5 px-0.5 text-body-sm text-destructive">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
      {identityDialog}
    </>
  );
}
