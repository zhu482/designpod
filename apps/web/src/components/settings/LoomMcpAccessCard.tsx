import { useLingui } from "@lingui/react/macro";
import { Button } from "@designpod/ui-web";
import { Check, Copy } from "lucide-react";
import { useCopyText } from "../../lib/copy-text";
import { SETTINGS_PILL_BUTTON, SettingsGroup, SettingsRow } from "./SettingsRows";

function buildHttpMcpSnippet(mcpUrl: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        loom: {
          type: "http",
          url: mcpUrl,
          headers: {
            Authorization: "Bearer <YOUR_ODB_API_KEY>",
          },
        },
      },
    },
    null,
    2,
  );
}

function buildStdioMcpSnippet(): string {
  return JSON.stringify(
    {
      mcpServers: {
        loom: {
          command: "loom-mcp-server",
          args: ["--data-dir", "<YOUR_ODB_DATA_DIR>", "--space-id", "default"],
        },
      },
    },
    null,
    2,
  );
}

/**
 * Exposes ready-to-copy Loom MCP connection endpoints and Claude Code / Cursor / Codex
 * config snippets directly beneath API keys.
 */
export function LoomMcpAccessCard() {
  const { t } = useLingui();
  const origin =
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "http://127.0.0.1:3000";
  const mcpUrl = `${origin}/api/mcp`;
  const httpConfigJson = buildHttpMcpSnippet(mcpUrl);
  const stdioConfigJson = buildStdioMcpSnippet();

  const [urlCopied, copyUrl] = useCopyText();
  const [httpCopied, copyHttp] = useCopyText();
  const [stdioCopied, copyStdio] = useCopyText();

  return (
    <SettingsGroup
      title={t`DesignPod MCP Access`}
      meta={t`15 DesignPod canvas & creation tools + 4 bot task tools + Resources + Prompts`}
      data-testid="loom-mcp-access"
    >
      <SettingsRow
        label={
          <div>
            <div>{t`Remote Streamable HTTP MCP Endpoint`}</div>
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
            {urlCopied ? <Check className="mr-1.5 size-3.5" /> : <Copy className="mr-1.5 size-3.5" />}
            {urlCopied ? t`Copied URL` : t`Copy URL`}
          </Button>
        }
      />
      <SettingsRow
        label={t`HTTP MCP Client Config (Claude Code / Cursor / Codex)`}
        control={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className={SETTINGS_PILL_BUTTON}
            onClick={() => void copyHttp(httpConfigJson)}
          >
            {httpCopied ? <Check className="mr-1.5 size-3.5" /> : <Copy className="mr-1.5 size-3.5" />}
            {httpCopied ? t`Copied HTTP config` : t`Copy HTTP config`}
          </Button>
        }
      >
        <pre className="mt-2.5 overflow-x-auto rounded-2xl border border-border/50 bg-muted/40 p-3 font-mono text-[11px] leading-relaxed text-foreground/85">
          {httpConfigJson}
        </pre>
      </SettingsRow>
      <SettingsRow
        label={t`Local stdio MCP Config (offline direct)`}
        control={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className={SETTINGS_PILL_BUTTON}
            onClick={() => void copyStdio(stdioConfigJson)}
          >
            {stdioCopied ? <Check className="mr-1.5 size-3.5" /> : <Copy className="mr-1.5 size-3.5" />}
            {stdioCopied ? t`Copied stdio config` : t`Copy stdio config`}
          </Button>
        }
      >
        <pre className="mt-2.5 overflow-x-auto rounded-2xl border border-border/50 bg-muted/40 p-3 font-mono text-[11px] leading-relaxed text-foreground/85">
          {stdioConfigJson}
        </pre>
      </SettingsRow>
    </SettingsGroup>
  );
}
