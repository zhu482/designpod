import { Trans, useLingui } from "@lingui/react/macro";
import { emitLoomCanvasEvent } from "@designpod/canvas-workbench/events";
import type { LoomFigmaTokenStatus } from "@designpod/canvas-contracts/ipc";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  InlineFieldError,
  Input,
} from "@designpod/ui-web";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  ShieldCheck,
} from "lucide-react";
import { useRef, useState } from "react";
import { loomFigmaApi } from "../../lib/loom/loom-api-client";
import { DESIGNPOD_QUERY_KEYS } from "../../lib/loom/loom-query-keys";
import { useSave } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";

/** Figma's file browser where users open Settings from their top-left account avatar. */
export const FIGMA_TOKEN_SETTINGS_URL = "https://www.figma.com/files";

type GuideStep = 1 | 2 | 3;

function FigmaBrandMark() {
  return <img src="/loom/apps/figma.png" alt="" className="size-6 object-contain" />;
}

/** Realistic Figma Settings > Security modal preview (actual Figma tab bar + blue link). */
function FigmaStepOnePreview() {
  return (
    <div
      aria-hidden="true"
      className="select-none space-y-2.5 rounded-xl border border-border/80 bg-card p-3"
    >
      <div className="flex items-center gap-2 border-b border-border/60 pb-2 text-[11px] whitespace-nowrap">
        <span className="text-muted-foreground">Account</span>
        <span className="text-muted-foreground">Community</span>
        <span className="text-muted-foreground">Notifications</span>
        <span className="rounded-md bg-muted px-2 py-0.5 font-semibold text-foreground">
          Security
        </span>
      </div>

      <div className="space-y-1">
        <div className="text-label font-semibold text-foreground">Personal access tokens</div>
        <div className="text-caption leading-[16px] text-muted-foreground">
          Personal access tokens allow you to access your own data via the API.
        </div>
        <div className="pt-0.5">
          <span className="inline-flex items-center rounded-md bg-blue-500/10 px-1.5 py-0.5 text-caption font-medium text-blue-600 ring-1 ring-blue-500/25 dark:text-blue-400">
            Generate new token
          </span>
        </div>
      </div>
    </div>
  );
}

/** Realistic Figma "Generate new token" form preview (actual Token name, Expiration, Scopes). */
function FigmaStepTwoPreview() {
  return (
    <div
      aria-hidden="true"
      className="select-none space-y-2.5 rounded-xl border border-border/80 bg-card p-3"
    >
      <div className="grid grid-cols-5 gap-2">
        <div className="col-span-3 space-y-1">
          <div className="text-[11px] font-medium text-foreground">Token name</div>
          <div className="rounded-md border border-border/70 bg-muted/60 px-2.5 py-1 font-mono text-caption text-foreground">
            DesignPod
          </div>
        </div>
        <div className="col-span-2 space-y-1">
          <div className="text-[11px] font-medium text-foreground">Expiration</div>
          <div className="flex items-center justify-between rounded-md border border-border/70 bg-background px-2.5 py-1 text-caption font-medium text-foreground">
            <span>90 days</span>
            <ChevronDown className="size-3 text-muted-foreground" />
          </div>
        </div>
      </div>

      <div className="space-y-1.5 border-t border-border/60 pt-2">
        <div className="text-[11px] font-semibold text-foreground">Scopes</div>

        <div className="space-y-1">
          <div className="text-[10px] font-medium text-muted-foreground">Users</div>
          <div className="flex items-start gap-2 rounded-md bg-muted/50 px-2 py-1 ring-1 ring-blue-500/25">
            <span className="mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-[4px] bg-blue-600 text-white">
              <Check className="size-2.5 stroke-[3]" />
            </span>
            <div className="min-w-0 leading-tight">
              <div className="font-mono text-[11px] font-medium text-foreground">
                current_user:read
              </div>
              <div className="truncate text-[10px] text-muted-foreground">
                Read the current user&apos;s name, email, and profile image
              </div>
            </div>
          </div>
        </div>

        <div className="space-y-1">
          <div className="text-[10px] font-medium text-muted-foreground">Files</div>
          <div className="flex items-start gap-2 rounded-md bg-muted/50 px-2 py-1 ring-1 ring-blue-500/25">
            <span className="mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-[4px] bg-blue-600 text-white">
              <Check className="size-2.5 stroke-[3]" />
            </span>
            <div className="min-w-0 leading-tight">
              <div className="font-mono text-[11px] font-medium text-foreground">
                file_content:read
              </div>
              <div className="truncate text-[10px] text-muted-foreground">
                Read the contents of and render images from files
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Realistic Figma token-created banner with one-time copy bar. */
function FigmaStepThreePreview() {
  return (
    <div
      aria-hidden="true"
      className="select-none space-y-2 rounded-xl border border-border/80 bg-card p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-caption font-semibold text-foreground">Copy this token now</span>
        <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-medium text-destructive">
          <Trans>Shown only once</Trans>
        </span>
      </div>
      <div className="flex items-center justify-between gap-2 rounded-lg border border-border/80 bg-muted/50 px-2.5 py-1.5">
        <span className="truncate font-mono text-caption text-foreground">
          figd_x9K2mP7vQ4nR8tL...8qR
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-blue-600 px-2.5 py-0.5 text-[11px] font-medium text-white">
          <Copy className="size-3" />
          <span>Copy this token</span>
        </span>
      </div>
    </div>
  );
}

/**
 * The single place a Figma Personal Access Token is entered. Onboarding opens it in place; every
 * other entry point routes to Settings > Figma, which opens it. The token is verified with Figma
 * before it is saved, and canvases waiting on it are told once it is connected.
 */
export function FigmaTokenSetupDialog({
  open,
  onOpenChange,
  reason,
  onConnected,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** `rejected`: a saved token stopped working, so the copy asks for a fresh one. */
  reason?: "missing" | "rejected" | undefined;
  onConnected?: (status: LoomFigmaTokenStatus) => void;
}) {
  const { t } = useLingui();
  const [step, setStep] = useState<GuideStep>(1);
  const [token, setToken] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const save = useSave({
    save: (value: string) => loomFigmaApi.saveToken(value),
    stale: [DESIGNPOD_QUERY_KEYS.figmaToken, DESIGNPOD_QUERY_KEYS.appClis],
    onSaved: (status) => {
      setToken("");
      setStep(1);
      emitLoomCanvasEvent(
        "loom:figma-token-connected",
        status.accountLabel ? { accountLabel: status.accountLabel } : {},
      );
      onConnected?.(status);
      onOpenChange(false);
    },
  });

  const trimmed = token.trim();
  const formatValid = trimmed.startsWith("figd_") && trimmed.length >= 20;

  const tabs: Array<{ id: GuideStep; label: string }> = [
    { id: 1, label: t`1. Open Security` },
    { id: 2, label: t`2. Select scopes` },
    { id: 3, label: t`3. Copy token` },
  ];

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          save.reset();
          setStep(1);
        }
        onOpenChange(next);
      }}
    >
      <DialogContent
        className="gap-5 rounded-3xl p-6 sm:max-w-[520px]"
        data-testid="figma-token-setup-dialog"
      >
        <DialogHeader className="flex flex-row items-center gap-3 space-y-0 text-start">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border/70 bg-muted/50">
            <FigmaBrandMark />
          </div>
          <div className="min-w-0 space-y-0.5">
            <DialogTitle className="text-heading3 leading-[24px] font-semibold">
              <Trans>Connect Figma</Trans>
            </DialogTitle>
            <DialogDescription className="text-label leading-[18px]">
              {reason === "rejected" ? (
                <Trans>
                  Figma no longer accepts the saved token. Create a new one to keep pasting designs.
                </Trans>
              ) : (
                <Trans>
                  Configure a read-only token so pasted Figma frames and links match the original.
                </Trans>
              )}
            </DialogDescription>
          </div>
        </DialogHeader>

        {/* Clean 3-Step Guide Card (single nested layer) */}
        <div className="space-y-3 rounded-2xl border border-border/70 bg-muted/40 p-4">
          <div
            role="tablist"
            aria-label={t`Token setup steps`}
            className="grid grid-cols-3 gap-1 rounded-full border border-border/70 bg-card p-1"
          >
            {tabs.map((item) => {
              const active = step === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`figma-guide-tab-${item.id}`}
                  onClick={() => setStep(item.id)}
                  className={`rounded-full px-2 py-1 text-caption font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    active
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {step === 1 ? (
            <div role="tabpanel" className="space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <p className="text-caption leading-[18px] text-foreground">
                  <Trans>
                    Click your top-left avatar in Figma, open Settings, switch to Security, and
                    click Generate new token.
                  </Trans>
                </p>
                <a
                  href={FIGMA_TOKEN_SETTINGS_URL}
                  target="_blank"
                  rel="noreferrer"
                  data-testid="figma-token-open-settings"
                  className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary px-3 py-1 text-caption font-medium text-primary-foreground whitespace-nowrap transition-colors hover:bg-primary/90"
                >
                  <Trans>Open Figma</Trans>
                  <ExternalLink className="size-3" />
                </a>
              </div>

              <FigmaStepOnePreview />

              <div className="flex items-center justify-end">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="inline-flex items-center gap-1 text-caption text-muted-foreground transition-colors hover:text-foreground"
                >
                  <Trans>Clicked Generate new token, next</Trans>
                  <ArrowRight className="size-3" />
                </button>
              </div>
            </div>
          ) : null}

          {step === 2 ? (
            <div role="tabpanel" className="space-y-2.5">
              <p className="text-caption leading-[18px] text-foreground">
                <Trans>
                  Set Expiration to 90 days, check current_user:read and file_content:read, then
                  click Generate token.
                </Trans>
              </p>

              <FigmaStepTwoPreview />

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="inline-flex items-center gap-1 text-caption text-muted-foreground transition-colors hover:text-foreground"
                >
                  <ArrowLeft className="size-3" />
                  <Trans>Back</Trans>
                </button>
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="inline-flex items-center gap-1 text-caption text-muted-foreground transition-colors hover:text-foreground"
                >
                  <Trans>Generated token, next</Trans>
                  <ArrowRight className="size-3" />
                </button>
              </div>
            </div>
          ) : null}

          {step === 3 ? (
            <div role="tabpanel" className="space-y-2.5">
              <p className="text-caption leading-[18px] text-foreground">
                <Trans>
                  Click Copy this token to copy the full figd_ token, then paste it into the box
                  below.
                </Trans>
              </p>

              <FigmaStepThreePreview />

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="inline-flex items-center gap-1 text-caption text-muted-foreground transition-colors hover:text-foreground"
                >
                  <ArrowLeft className="size-3" />
                  <Trans>Back</Trans>
                </button>
                <button
                  type="button"
                  onClick={() => inputRef.current?.focus()}
                  className="inline-flex items-center gap-1 text-caption text-muted-foreground transition-colors hover:text-foreground"
                >
                  <Trans>Focus token input</Trans>
                  <ArrowDown className="size-3" />
                </button>
              </div>
            </div>
          ) : null}
        </div>

        {/* Always-accessible Token Input + Footer */}
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (trimmed && !save.pending) save.run(trimmed);
          }}
        >
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="figma-pat-input"
                className="text-body-sm font-semibold text-foreground"
              >
                <Trans>Paste Figma Token</Trans>
              </label>
              <span
                className={`text-caption font-medium ${
                  formatValid ? "text-success" : "text-muted-foreground"
                }`}
              >
                {formatValid ? <Trans>Valid format</Trans> : <Trans>Starts with figd_</Trans>}
              </span>
            </div>
            <Input
              ref={inputRef}
              id="figma-pat-input"
              size="sm"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={token}
              placeholder="figd_..."
              aria-label={t`Figma personal access token`}
              data-testid="figma-token-input"
              className="font-mono"
              onChange={(event) => {
                setToken(event.target.value);
                if (save.error) save.reset();
              }}
            />
            {save.error ? (
              <InlineFieldError message={errorText(save.error, t`Could not verify this token`)} />
            ) : null}
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-3">
            <div className="flex items-center gap-1.5 text-caption text-muted-foreground">
              <ShieldCheck className="size-4 shrink-0 text-success" />
              <span>
                <Trans>Read-only access, stored encrypted locally</Trans>
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="rounded-full"
                disabled={save.pending}
                onClick={() => onOpenChange(false)}
              >
                <Trans>Cancel</Trans>
              </Button>
              <Button
                type="submit"
                size="sm"
                className="rounded-full"
                disabled={!trimmed || save.pending}
                data-testid="figma-token-save"
              >
                {save.pending ? t`Verifying…` : t`Save and connect`}
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
