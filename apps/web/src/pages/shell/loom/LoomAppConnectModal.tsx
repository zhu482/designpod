import { Trans, useLingui } from "@lingui/react/macro";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  InlineFieldError,
  Input,
} from "@opendesignbot/ui-web";
import { ExternalLink } from "lucide-react";
import { useState } from "react";
import { loomAppClisApi } from "../../../lib/loom/loom-api-client";
import type { LoomCuratedApp } from "../../../lib/loom/loom-marketplace-catalog";
import { errorText } from "../../../lib/query/user-error";

export function LoomAppConnectModal({
  app,
  open,
  onClose,
  onConnected,
}: {
  app: LoomCuratedApp | null;
  open: boolean;
  onClose: () => void;
  onConnected: (message: string) => void;
}) {
  const { t } = useLingui();
  const [token, setToken] = useState("");
  const [endpoint, setEndpoint] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!app) return null;

  async function handleSubmit() {
    if (!app) return;
    const trimmed = token.trim();
    if (!trimmed) {
      setError(t`Enter your access token first.`);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const targetId = app.cliAppId ?? app.id;
      await loomAppClisApi.configureToken(targetId, {
        token: trimmed,
        ...(endpoint.trim() ? { endpoint: endpoint.trim() } : {}),
      });
      setToken("");
      setEndpoint("");
      onConnected(t`${app.name} connected to workspace.`);
      onClose();
    } catch (err) {
      setError(errorText(err, t`Could not save access token`));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setError(null);
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t`Connect ${app.name}`}</DialogTitle>
          <DialogDescription>{app.description}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4 pt-1">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-label text-muted-foreground">
              <span>
                <Trans>Personal access token</Trans>
              </span>
              {app.tokenHelpUrl ? (
                <a
                  href={app.tokenHelpUrl}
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
            <Input
              size="sm"
              type="password"
              value={token}
              placeholder={t`Paste personal access token`}
              aria-label={t`${app.name} access token`}
              onChange={(event) => setToken(event.target.value)}
            />
          </div>

          {app.id === "pixso" ? (
            <div className="space-y-1.5">
              <span className="block text-label text-muted-foreground">
                <Trans>Optional MCP endpoint</Trans>
              </span>
              <Input
                size="sm"
                value={endpoint}
                placeholder="http://127.0.0.1:3667/mcp"
                aria-label={t`Pixso MCP endpoint`}
                onChange={(event) => setEndpoint(event.target.value)}
              />
            </div>
          ) : null}

          {error ? <InlineFieldError message={error} /> : null}

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={saving}>
              <Trans>Cancel</Trans>
            </Button>
            <Button type="button" size="sm" onClick={() => void handleSubmit()} disabled={saving}>
              {saving ? t`Connecting…` : t`Save & Connect`}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
