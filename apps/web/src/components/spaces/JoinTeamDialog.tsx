import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from "@designpod/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { ArrowRight, Link2 } from "lucide-react";
import { useState } from "react";
import { desktopBridge } from "../../lib/platform/desktop";

const INVITE_PATH_RE = /^\/(?:join|invite)\/[A-Za-z0-9_-]{4,200}$/;
const RAW_INVITE_ID_RE = /^[A-Za-z0-9_-]{8,200}$/;

export type ResolvedTeamInviteTarget =
  | { kind: "internal"; path: string }
  | { kind: "external"; url: string };

/**
 * Parses a pasted team invitation link (same-origin, cross-origin LAN/tunnel/cloud URL,
 * or raw invitation ID) into a safe navigation target. Rejects arbitrary non-invite URLs.
 */
export function parseTeamInviteInput(
  rawInput: string,
  currentOrigin: string = typeof window !== "undefined" ? window.location.origin : "",
): ResolvedTeamInviteTarget | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  if (INVITE_PATH_RE.test(trimmed)) {
    return { kind: "internal", path: trimmed };
  }

  if (RAW_INVITE_ID_RE.test(trimmed)) {
    return { kind: "internal", path: `/join/${trimmed}` };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  if (!INVITE_PATH_RE.test(normalizedPath)) return null;

  if (currentOrigin && parsed.origin === currentOrigin) {
    return { kind: "internal", path: normalizedPath };
  }
  return { kind: "external", url: `${parsed.origin}${normalizedPath}` };
}

/** Modal allowing a user to join another team by pasting an invite link or invitation ID. */
export function JoinTeamDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useLingui();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (connecting) return;
    const resolved = parseTeamInviteInput(value);
    if (!resolved) {
      setError(t`Please enter a valid team invite link (e.g. https://.../join/...)`);
      return;
    }
    const connectInvite =
      resolved.kind === "external" ? desktopBridge()?.server?.connectInvite : undefined;
    if (resolved.kind === "external" && connectInvite) {
      setConnecting(true);
      setError(null);
      try {
        const result = await connectInvite(resolved.url);
        if (!result.ok) {
          setError(result.error ?? t`Could not connect to that team server`);
          return;
        }
        setValue("");
        onOpenChange(false);
        return;
      } catch (err) {
        setError(err instanceof Error ? err.message : t`Could not connect to that team server`);
        return;
      } finally {
        setConnecting(false);
      }
    }
    setError(null);
    setValue("");
    onOpenChange(false);
    const destination = resolved.kind === "internal" ? resolved.path : resolved.url;
    window.location.assign(destination);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) {
          setValue("");
          setError(null);
        }
      }}
    >
      <DialogContent className="sm:max-w-[440px] rounded-3xl">
        <DialogHeader>
          <DialogTitle>
            <Trans>Join a team</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>
              Paste the invite link shared by your teammate to join their organization and shared
              workspace. Your own personal workspace will remain untouched.
            </Trans>
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="relative">
            <Link2 className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              size="lg"
              type="text"
              autoFocus
              autoComplete="off"
              aria-label={t`Team invite link`}
              placeholder={t`Paste invite link (e.g. http://.../join/...)`}
              className="ps-9"
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
                if (error) setError(null);
              }}
            />
          </div>
          {error ? (
            <p role="alert" className="text-body-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter className="gap-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              className="rounded-full"
              disabled={connecting}
              onClick={() => onOpenChange(false)}
            >
              <Trans>Cancel</Trans>
            </Button>
            <Button
              type="submit"
              className="gap-1.5 rounded-full px-5"
              disabled={connecting || !value.trim()}
            >
              <Trans>Continue</Trans>
              <ArrowRight className="size-3.5" />
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
