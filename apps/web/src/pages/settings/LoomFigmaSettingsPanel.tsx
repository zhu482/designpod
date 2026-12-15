import { Button } from "@designpod/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { FigmaTokenSetupDialog } from "../../components/settings/FigmaTokenSetupDialog";
import {
  SETTINGS_PILL_BUTTON,
  SettingsGroup,
  SettingsRow,
} from "../../components/settings/SettingsRows";
import type { FigmaSetupReason } from "../../lib/loom/figma-setup-request";
import { useFigmaSetupRequests } from "../../lib/loom/figma-setup-request";
import { loomFigmaApi } from "../../lib/loom/loom-api-client";
import { DESIGNPOD_QUERY_KEYS } from "../../lib/loom/loom-query-keys";
import { useSave } from "../../lib/query/query";

export function LoomFigmaSettingsPanel() {
  const { t } = useLingui();
  const status = useQuery({
    queryKey: DESIGNPOD_QUERY_KEYS.figmaToken,
    queryFn: () => loomFigmaApi.tokenStatus(),
    staleTime: 15_000,
  });
  const [setup, setSetup] = useState<{ reason: FigmaSetupReason } | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  useFigmaSetupRequests((reason) => setSetup({ reason }));
  const disconnect = useSave({
    save: () => loomFigmaApi.clearToken(),
    stale: [DESIGNPOD_QUERY_KEYS.figmaToken, DESIGNPOD_QUERY_KEYS.appClis],
    onSaved: () => setConfirmDisconnect(false),
  });

  const data = status.data;
  const connected = Boolean(data?.configured);
  const fromServer = data?.origin === "env";
  const fromSpace = data?.origin === "space";
  const fromExternal = fromServer || fromSpace;

  return (
    <div className="space-y-6" data-testid="figma-settings-panel">
      <SettingsGroup title={<Trans>Connection</Trans>}>
        <SettingsRow
          label={
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">
                  {connected ? <Trans>Connected</Trans> : <Trans>Not connected</Trans>}
                </span>
                {connected ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-caption font-medium text-success">
                    <Check className="size-3" />
                    {fromServer ? (
                      <Trans>Server token</Trans>
                    ) : fromSpace ? (
                      <Trans>Shared by team host</Trans>
                    ) : (
                      (data?.accountLabel ?? t`Figma`)
                    )}
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 text-label text-muted-foreground">
                {connected ? (
                  <span className="font-mono">{data?.maskedToken}</span>
                ) : (
                  <Trans>
                    Without a token, pasted frames are rebuilt locally and links stay as links.
                  </Trans>
                )}
              </p>
            </div>
          }
          control={
            <>
              {connected && !fromExternal ? (
                <Button
                  variant="ghost"
                  size="sm"
                  data-testid="figma-settings-disconnect"
                  onClick={() => setConfirmDisconnect(true)}
                >
                  <Trans>Disconnect</Trans>
                </Button>
              ) : null}
              <Button
                variant="secondary"
                size="sm"
                className={SETTINGS_PILL_BUTTON}
                data-testid="figma-settings-configure"
                onClick={() => setSetup({ reason: "missing" })}
              >
                {connected && !fromExternal ? (
                  <Trans>Replace token</Trans>
                ) : (
                  <Trans>Connect Figma</Trans>
                )}
              </Button>
            </>
          }
        />
      </SettingsGroup>

      <FigmaTokenSetupDialog
        open={setup !== null}
        reason={setup?.reason}
        onOpenChange={(open) => {
          if (!open) setSetup(null);
        }}
      />
      {confirmDisconnect ? (
        <ConfirmDialog
          title={t`Disconnect Figma?`}
          onCancel={() => {
            disconnect.reset();
            setConfirmDisconnect(false);
          }}
          busy={disconnect.pending}
          error={disconnect.error ? t`Could not disconnect` : null}
          confirmLabel={<Trans>Disconnect</Trans>}
          onConfirm={() => disconnect.run()}
        />
      ) : null}
    </div>
  );
}
