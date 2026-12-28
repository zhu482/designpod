import { computerHoursOut } from "@designpod/contracts";
import { isModelRequiredSendError, normalizeRunError } from "@designpod/core";
import { translateRunError } from "@designpod/i18n/run-error";
import { Button, FailureStateCard } from "@designpod/ui-web";
import { i18n } from "@lingui/core";
import { useLingui } from "@lingui/react/macro";
import { CircleAlert, FileText as FileIcon, RefreshCw as RotateCw } from "lucide-react";
import type { RefObject } from "react";
import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { useBilling } from "../../../components/billing/SubscriptionGate";

export function ComposerError({
  sendError,
  imageConfirmation = false,
  onSendAsFile,
  runError,
  runErrorId,
  onRunErrorPresented,
  onOpenModels,
  onOpenConnections,
  onOpenBilling,
  onDismissError,
  onRetryRun,
  textareaRef,
}: {
  sendError: string | null;
  /** A recoverable image/model mismatch: a warning with its two ways forward. */
  imageConfirmation?: boolean;
  onSendAsFile?: () => void;
  runError: string | null;
  runErrorId: string | null;
  onRunErrorPresented: (runId: string) => void;
  onOpenModels: () => void;
  onOpenConnections: () => void;
  onOpenBilling: () => void;
  onDismissError: () => void;
  onRetryRun?: () => void;
  textareaRef: RefObject<HTMLElement | null>;
}) {
  const { t } = useLingui();
  const billing = useBilling().status;
  const runErrorRef = useRef<HTMLDivElement>(null);
  const fileNoteId = useId();
  const presentedRunErrorIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!runError || !runErrorId) return;
    const currentRunErrorId = runErrorId;
    if (presentedRunErrorIdRef.current === currentRunErrorId) return;
    let intersecting = false;
    let frame: number | undefined;
    let mutations: MutationObserver | undefined;
    function stopRechecking() {
      mutations?.disconnect();
      mutations = undefined;
      document.removeEventListener("transitionend", scheduleCheck);
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
    }
    function cleanup() {
      stopRechecking();
      observer?.disconnect();
      document.removeEventListener("visibilitychange", recordIfPresented);
    }
    function scheduleCheck() {
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        recordIfPresented();
      });
    }
    function recordIfPresented() {
      const element = runErrorRef.current;
      if (!intersecting || !element || document.visibilityState !== "visible") return;
      if (presentedRunErrorIdRef.current === currentRunErrorId) return;
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      // Without hit testing (older engines, test DOMs) an element with a box is
      // on screen, which is all this check can know.
      if (typeof document.elementFromPoint !== "function") {
        presentedRunErrorIdRef.current = currentRunErrorId;
        cleanup();
        onRunErrorPresented(currentRunErrorId);
        return;
      }
      const topElement = document.elementFromPoint(
        (Math.max(0, rect.left) + Math.min(window.innerWidth, rect.right)) / 2,
        (Math.max(0, rect.top) + Math.min(window.innerHeight, rect.bottom)) / 2,
      );
      if (topElement && (topElement === element || element.contains(topElement))) {
        presentedRunErrorIdRef.current = currentRunErrorId;
        cleanup();
        onRunErrorPresented(currentRunErrorId);
        return;
      }
      // Only watch for an occluder to move while an unseen card is in view.
      if (!mutations) {
        mutations = new MutationObserver(scheduleCheck);
        mutations.observe(document.body, { attributes: true, childList: true, subtree: true });
        document.addEventListener("transitionend", scheduleCheck);
      }
    }
    const element = runErrorRef.current;
    const observer =
      element && typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver((entries) => {
            const entry = entries.filter((entry) => entry.target === element).at(-1);
            if (!entry) return;
            intersecting = entry.isIntersecting;
            if (intersecting) recordIfPresented();
            else stopRechecking();
          })
        : null;
    document.addEventListener("visibilitychange", recordIfPresented);
    if (observer && element) observer.observe(element);
    else {
      intersecting = true;
      recordIfPresented();
    }
    return cleanup;
  }, [onRunErrorPresented, runError, runErrorId]);
  const normalizedRunError = runError
    ? normalizeRunError(runError, translateRunError, i18n.locale || "en")
    : null;
  // The one action that fixes the failure; a transient one already says to try again.
  const recovery = sendError ? undefined : normalizedRunError?.recovery;
  const hoursOut = recovery === "plan" && billing ? computerHoursOut(billing) : null;
  const hoursOutSummary =
    hoursOut === "trial"
      ? t`Your trial's computer hours are used up.`
      : hoursOut === "cancelled_trial"
        ? t`Cancelled trials have no computer hours.`
        : hoursOut === "plan"
          ? t`This month's computer hours are used up.`
          : null;
  const recoveryAction =
    recovery === "model"
      ? { label: t`Choose a model`, onClick: onOpenModels }
      : recovery === "connection"
        ? {
            label: normalizedRunError?.kind === "auth" ? t`Replace key` : t`Connect a model`,
            onClick: onOpenConnections,
          }
        : hoursOut && billing?.canManage
          ? {
              label:
                hoursOut === "trial"
                  ? t`Start plan now`
                  : hoursOut === "cancelled_trial"
                    ? t`Renew plan`
                    : t`Upgrade`,
              onClick: onOpenBilling,
            }
          : null;

  const warning = Boolean(sendError) && imageConfirmation;
  const dismiss = () => {
    onDismissError();
    window.requestAnimationFrame(() => textareaRef.current?.focus());
  };
  if (!sendError && !runError) return null;

  const primaryAction = recoveryAction
    ? {
        label: recoveryAction.label,
        onClick: recoveryAction.onClick,
        testId: "composer-error-action",
      }
    : !sendError && runError && !recovery && onRetryRun
      ? {
          label: (
            <>
              <RotateCw className="size-3" aria-hidden="true" />
              <span>{t`Try again`}</span>
            </>
          ),
          onClick: onRetryRun,
          testId: "composer-error-retry",
        }
      : undefined;

  const card = (
    <FailureStateCard
      ref={runErrorRef}
      variant="bar"
      tone={warning ? "warning" : "error"}
      icon={
        warning ? undefined : (
          <CircleAlert
            className="size-4 shrink-0 text-destructive"
            strokeWidth={1.75}
            aria-hidden="true"
          />
        )
      }
      testId="composer-error"
      className={
        warning
          ? "mb-3 animate-in fade-in-0 slide-in-from-bottom-1 duration-150 motion-reduce:animate-none"
          : "w-full !rounded-2xl !border-border/80 !bg-popover/95 !px-4 !py-2.5 !shadow-[0_10px_32px_rgba(20,21,24,0.12)] backdrop-blur-md animate-in fade-in-0 slide-in-from-top-2 duration-200 motion-reduce:animate-none"
      }
      rawError={!sendError && runError ? normalizedRunError?.details : undefined}
      primaryAction={primaryAction}
      onDismiss={dismiss}
      dismissLabel={t`Dismiss error`}
    >
      <div className="min-w-0">
        {isModelRequiredSendError(sendError) ? (
          <button
            type="button"
            data-testid="composer-error-open-models"
            onClick={onOpenConnections}
            className="text-left font-medium underline underline-offset-2 hover:text-primary"
          >
            {sendError}
          </button>
        ) : (
          <span className="font-medium text-popover-foreground">
            {sendError ?? hoursOutSummary ?? normalizedRunError?.summary ?? null}
          </span>
        )}
        {warning && onSendAsFile ? (
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-describedby={fileNoteId}
              onClick={onSendAsFile}
            >
              <FileIcon data-icon="inline-start" aria-hidden="true" />
              {t`Send as file`}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={onOpenModels}>
              {t`Change model`}
            </Button>
            <p id={fileNoteId} className="basis-full text-label text-muted-foreground">
              {t`The bot can use the file but won't see the picture.`}
            </p>
          </div>
        ) : null}
      </div>
    </FailureStateCard>
  );

  if (warning || typeof document === "undefined") {
    return card;
  }

  return createPortal(
    <div
      data-testid="composer-error-toast"
      style={{ zIndex: "var(--z-toast, 100)" }}
      className="pointer-events-none fixed top-4 left-1/2 w-[min(calc(100vw-2rem),560px)] -translate-x-1/2 [&>*]:pointer-events-auto"
    >
      {card}
    </div>,
    document.body,
  );
}
