import type { LoomPersonalAsset } from "@loom/contracts/ipc";
import { Check, FolderOpen, Plus, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { TRANSCRIPT_CONTENT_PADDING } from "../../../lib/chat/transcript-layout";
import { loomPersonalAssetsApi } from "../../../lib/loom/loom-api-client";

function isImageAsset(asset: LoomPersonalAsset): boolean {
  if (asset.kind === "image") return true;
  const mime = asset.versions.at(-1)?.mime ?? "";
  return mime.toLowerCase().startsWith("image/");
}

function shortBadge(asset: LoomPersonalAsset): string {
  const filename = asset.versions.at(-1)?.filename || asset.name;
  const dot = filename.lastIndexOf(".");
  if (dot > 0 && dot < filename.length - 1) {
    const ext = filename.slice(dot + 1).toUpperCase();
    if (/^[A-Z0-9]{2,5}$/.test(ext)) return ext;
  }
  switch (asset.kind) {
    case "text":
      return "MD";
    case "script":
      return "JSON";
    case "audio":
      return "MP3";
    case "video":
      return "MP4";
    case "slides":
      return "DECK";
    case "webpage":
      return "HTML";
    default:
      return "FILE";
  }
}

function truncateName(name: string, max = 16): string {
  const clean = name.trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

export function LoomChatRecalledAssetsStrip({
  draftText,
  agentId,
  onAttachAsset,
  onOpenLibrary,
}: {
  draftText: string;
  agentId?: string | undefined;
  onAttachAsset: (asset: LoomPersonalAsset) => Promise<void>;
  onOpenLibrary?: (() => void) | undefined;
}) {
  const [assets, setAssets] = useState<readonly LoomPersonalAsset[]>([]);
  const [dismissedQuery, setDismissedQuery] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [attachedIds, setAttachedIds] = useState<Set<string>>(() => new Set());
  const seqRef = useRef(0);

  const trimmed = draftText.trim();

  useEffect(() => {
    if (trimmed.length < 2) {
      seqRef.current += 1;
      setAssets([]);
      setAttachedIds(new Set());
      return;
    }
    if (dismissedQuery === trimmed) return;

    const seq = ++seqRef.current;
    const timer = window.setTimeout(() => {
      void loomPersonalAssetsApi
        .recall({ query: trimmed, agentId, limit: 5 })
        .then((res) => {
          if (seq !== seqRef.current) return;
          setAssets(res.assets ?? []);
        })
        .catch(() => {
          if (seq !== seqRef.current) return;
          setAssets([]);
        });
    }, 320);

    return () => window.clearTimeout(timer);
  }, [agentId, dismissedQuery, trimmed]);

  if (assets.length === 0 || dismissedQuery === trimmed) {
    return null;
  }

  return (
    <div className={`pointer-events-none flex justify-start ${TRANSCRIPT_CONTENT_PADDING}`}>
      <div className="pointer-events-auto flex max-w-full items-center gap-1.5 overflow-x-auto rounded-full border border-white/90 bg-card/92 px-3 py-1.5 shadow-[0_6px_20px_rgba(20,21,24,0.06)] backdrop-blur-md dark:border-border">
        <span className="inline-flex shrink-0 items-center gap-1 pr-1 text-[11px] font-medium text-muted-foreground">
          <Sparkles className="size-3 text-primary" strokeWidth={1.8} />
          <span>资料库召回</span>
        </span>

        {assets.map((asset) => {
          const latest = asset.versions.at(-1);
          const isImg = isImageAsset(asset);
          const attached = attachedIds.has(asset.id);
          const busy = busyId === asset.id;
          return (
            <button
              key={asset.id}
              type="button"
              disabled={busy}
              title={`点击附加到当前对话：${asset.name}${asset.style ? ` · ${asset.style}` : ""}`}
              onClick={async () => {
                setBusyId(asset.id);
                try {
                  await onAttachAsset(asset);
                  setAttachedIds((prev) => new Set(prev).add(asset.id));
                } finally {
                  setBusyId(null);
                }
              }}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[12px] transition-colors ${
                attached
                  ? "border-primary/40 bg-primary text-primary-foreground"
                  : "border-border/50 bg-[#F4F2F7]/80 text-foreground hover:bg-[#C7BEDB]/30 dark:bg-muted"
              }`}
            >
              {isImg ? (
                <img
                  src={loomPersonalAssetsApi.fileUrl(asset.id, latest?.id)}
                  alt={asset.name}
                  className="size-4 shrink-0 rounded-sm object-cover"
                />
              ) : (
                <span className="rounded-xs bg-card px-1 font-mono text-[10px] font-medium text-foreground">
                  {shortBadge(asset)}
                </span>
              )}
              <span className="max-w-[112px] truncate">{truncateName(asset.name, 14)}</span>
              {attached ? (
                <Check className="size-3 shrink-0" strokeWidth={2.2} />
              ) : (
                <Plus className="size-3 shrink-0 opacity-70" strokeWidth={2} />
              )}
            </button>
          );
        })}

        {onOpenLibrary ? (
          <button
            type="button"
            title="打开资料库"
            onClick={onOpenLibrary}
            className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <FolderOpen className="size-3" />
            <span>资料库</span>
          </button>
        ) : null}

        <button
          type="button"
          aria-label="收起资料库召回"
          onClick={() => setDismissedQuery(trimmed)}
          className="ml-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <X className="size-3" />
        </button>
      </div>
    </div>
  );
}
