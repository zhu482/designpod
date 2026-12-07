import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Globe, Loader2, Wifi } from "lucide-react";
import {
  fetchLoomLocalShareStatus,
  type LoomLocalShareMode,
  type LoomLocalShareStatus,
  setLoomLocalShareMode,
} from "../../lib/loom/loom-api-client";

const LOCAL_SHARE_QUERY_KEY = ["loom", "local-share-status"] as const;

function isEnglishUi(): boolean {
  if (typeof document !== "undefined") {
    const htmlLang = document.documentElement.lang?.trim().toLowerCase();
    if (htmlLang) return htmlLang.startsWith("en");
  }
  return false;
}

/**
 * Local-only reachability mode switcher for organization/space invites.
 * - Hidden completely (`null`) when deployed on a public server domain.
 * - On localhost, lets the host toggle invite links between LAN IPv4 and
 *   a managed Cloudflare Quick Tunnel (`https://*.trycloudflare.com`).
 */
export function LocalInviteShareBar({
  variant = "card",
  onModeChanged,
}: {
  variant?: "card" | "inline";
  onModeChanged?: () => void;
}) {
  const queryClient = useQueryClient();
  const isEn = isEnglishUi();

  const statusQuery = useQuery<LoomLocalShareStatus>({
    queryKey: LOCAL_SHARE_QUERY_KEY,
    queryFn: fetchLoomLocalShareStatus,
    staleTime: 10_000,
    retry: false,
  });

  const switchMode = useMutation({
    mutationFn: (mode: LoomLocalShareMode) => setLoomLocalShareMode(mode),
    onSuccess: (next) => {
      queryClient.setQueryData(LOCAL_SHARE_QUERY_KEY, next);
      onModeChanged?.();
    },
  });

  const status = statusQuery.data;
  if (!status?.enabled) return null;

  const switchingToTunnel = switchMode.isPending && switchMode.variables === "tunnel";
  const switchingToLan = switchMode.isPending && switchMode.variables === "lan";
  const activeMode: LoomLocalShareMode = switchingToTunnel
    ? "tunnel"
    : switchingToLan
      ? "lan"
      : status.mode;
  const isTunnelBusy = switchingToTunnel || status.tunnelStatus === "starting";

  return (
    <div
      data-testid="local-invite-share-bar"
      className={
        variant === "inline"
          ? "space-y-2 rounded-xl bg-muted/45 px-3.5 py-3"
          : "space-y-2 rounded-2xl border border-border/70 bg-muted/35 p-3.5"
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-2">
            <span className="text-caption font-medium text-foreground">
              {isEn ? "Local invite address" : "本机分享通道"}
            </span>
            <span className="truncate font-mono text-[11px] tabular-nums text-muted-foreground">
              {isTunnelBusy
                ? isEn
                  ? "Starting tunnel..."
                  : "正在建立加密通道..."
                : status.activeOrigin}
            </span>
          </div>
          {status.tunnelError ? (
            <p role="alert" className="text-[11px] text-destructive">
              {status.tunnelError}
            </p>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              {activeMode === "tunnel"
                ? isEn
                  ? "Public HTTPS tunnel active — anyone can join. Switch back to LAN to close."
                  : "公网加密通道已开启，异地同事可直接加入；切回局域网自动关闭。"
                : isEn
                  ? "Teammates on the same Wi-Fi / LAN can join directly."
                  : "同 Wi-Fi / 公司局域网同事可直接打开链接加入。"}
            </p>
          )}
        </div>

        <div
          role="radiogroup"
          aria-label={isEn ? "Local invite mode" : "本机邀请链接模式"}
          className="inline-flex shrink-0 items-center rounded-full border border-border/70 bg-background p-0.5"
        >
          <button
            type="button"
            role="radio"
            aria-checked={activeMode === "lan"}
            disabled={switchMode.isPending}
            onClick={() => {
              if (status.mode !== "lan") switchMode.mutate("lan");
            }}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-caption font-medium transition-colors ${
              activeMode === "lan"
                ? "bg-primary text-primary-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Wifi className="size-3.5" />
            <span>{isEn ? "LAN" : "局域网"}</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={activeMode === "tunnel"}
            disabled={switchMode.isPending || !status.tunnelAvailable}
            title={
              !status.tunnelAvailable
                ? isEn
                  ? "Install cloudflared first"
                  : "需先安装 cloudflared"
                : undefined
            }
            onClick={() => {
              if (status.mode !== "tunnel" || status.tunnelStatus !== "running") {
                switchMode.mutate("tunnel");
              }
            }}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-caption font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              activeMode === "tunnel"
                ? "bg-primary text-primary-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {isTunnelBusy ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Globe className="size-3.5" />
            )}
            <span>{isEn ? "Remote" : "远程穿透"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
