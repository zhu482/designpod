import { Button } from "@designpod/ui-web";
import { useLingui } from "@lingui/react/macro";
import { Check, Copy } from "lucide-react";
import { useCopyText } from "../../lib/copy-text";
import { SETTINGS_PILL_BUTTON, SettingsGroup, SettingsRow } from "./SettingsRows";

function buildHttpMcpSnippet(mcpUrl: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        designpod: {
          type: "http",
          url: mcpUrl,
          headers: {
            Authorization: "Bearer <YOUR_DESIGNPOD_API_KEY>",
          },
        },
      },
    },
    null,
    2,
  );
}

/**
 * Exposes one unified DesignPod MCP endpoint and universal client JSON config
 * directly above API keys.
 */
export function LoomMcpAccessCard() {
  const { t } = useLingui();
  const origin =
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "http://127.0.0.1:45173";
  const mcpUrl = `${origin}/api/mcp`;
  const httpConfigJson = buildHttpMcpSnippet(mcpUrl);

  const [urlCopied, copyUrl] = useCopyText();
  const [configCopied, copyConfig] = useCopyText();

  return (
    <SettingsGroup
      title={t`DesignPod MCP Access`}
      meta={t`12 tools · 10 resource families · 5 prompts`}
      data-testid="loom-mcp-access"
    >
      <SettingsRow
        label={
          <div>
            <div>{t`MCP Endpoint`}</div>
            <div className="mt-1 font-mono text-caption text-muted-foreground break-all">
              {mcpUrl}
            </div>
          </div>
        }
        control={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className={SETTINGS_PILL_BUTTON}
            onClick={() => void copyUrl(mcpUrl)}
          >
            {urlCopied ? (
              <Check className="mr-1.5 size-3.5" />
            ) : (
              <Copy className="mr-1.5 size-3.5" />
            )}
            {urlCopied ? t`Copied URL` : t`Copy URL`}
          </Button>
        }
      />
      <SettingsRow
        label={t`Universal MCP Client Config`}
        control={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className={SETTINGS_PILL_BUTTON}
            onClick={() => void copyConfig(httpConfigJson)}
          >
            {configCopied ? (
              <Check className="mr-1.5 size-3.5" />
            ) : (
              <Copy className="mr-1.5 size-3.5" />
            )}
            {configCopied ? t`Copied config` : t`Copy config`}
          </Button>
        }
      >
        <pre className="mt-2.5 overflow-x-auto rounded-2xl border border-border/50 bg-muted/40 p-3 font-mono text-[11px] leading-relaxed text-foreground/85">
          {httpConfigJson}
        </pre>
      </SettingsRow>
    </SettingsGroup>
  );
}
