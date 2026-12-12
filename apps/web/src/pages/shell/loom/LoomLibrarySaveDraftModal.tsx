import { useLingui } from "@lingui/react/macro";
import type { LoomPersonalAsset, LoomPersonalAssetKind } from "@designpod/canvas-contracts/ipc";
import { classifyLibraryModality } from "@designpod/canvas-contracts/library";
import {
  Checkbox,
  humanizeUiError,
  InlineFieldError,
  OptionSelect,
  toast,
} from "@designpod/ui-web";
import {
  Bookmark as BookmarkPlus,
  FileCode2,
  FileText,
  Headphones,
  LoaderCircle,
  Star,
} from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { loomPersonalAssetsApi } from "../../../lib/loom/loom-api-client";
import type { AssetPreviewStageMode } from "./LoomAssetPreviewModal";
import {
  AssetEditorialCard,
  AssetPrimaryButton,
  AssetSecondaryButton,
  LoomAssetPreviewModal,
} from "./LoomAssetPreviewModal";

export interface LoomLibrarySaveDraftPayload {
  readonly name: string;
  readonly filename: string;
  readonly kind: LoomPersonalAssetKind;
  readonly mime: string;
  readonly size?: number | undefined;
  readonly sourcePath?: string | undefined;
  readonly nodeId?: string | undefined;
  readonly text?: string | undefined;
  readonly url?: string | undefined;
  readonly previewUrl?: string | undefined;
}

export interface LoomLibrarySaveDraftRequest {
  readonly draftId: string;
  readonly agentId: string;
  readonly draft: LoomLibrarySaveDraftPayload;
  readonly resolve?: ((saved: boolean) => void) | undefined;
  readonly reject?: ((error: Error) => void) | undefined;
}

export interface LoomLibrarySaveDraftModalProps {
  readonly request: LoomLibrarySaveDraftRequest | null;
  readonly onClose: (saved: boolean) => void;
}

function formatAssetBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function matchesProjectScope(projectId: string | undefined, agentId: string): boolean {
  if (!projectId) return false;
  return projectId === agentId || projectId.endsWith(`::${agentId}`);
}

export function LoomLibrarySaveDraftModal({ request, onClose }: LoomLibrarySaveDraftModalProps) {
  const { t } = useLingui();
  const autoAnalyzeId = useId();
  const [name, setName] = useState("");
  const [style, setStyle] = useState("");
  const [usage, setUsage] = useState("");
  const [spaceId, setSpaceId] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [description, setDescription] = useState("");
  const [rating, setRating] = useState(0);
  const [autoAnalyze, setAutoAnalyze] = useState(true);
  const [spaces, setSpaces] = useState<Array<{ id: string; name: string }>>([]);
  const [existingAsset, setExistingAsset] = useState<LoomPersonalAsset | null>(null);
  const [naturalDim, setNaturalDim] = useState<{ w: number; h: number } | null>(null);
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const draft = request?.draft ?? null;
  const modality = useMemo(() => {
    if (!draft) return "doc" as const;
    return classifyLibraryModality(
      draft.filename || draft.sourcePath || draft.name,
      draft.mime,
      draft.kind,
    );
  }, [draft]);

  useEffect(() => {
    if (!request) return;
    const currentDraft = request.draft;
    setName(currentDraft.name);
    setStyle("");
    setUsage("");
    setSpaceId("");
    setTagsText("");
    setDescription("");
    setRating(0);
    setAutoAnalyze(true);
    setExistingAsset(null);
    setNaturalDim(null);
    setTextPreview(currentDraft.text !== undefined ? currentDraft.text.slice(0, 40_000) : null);
    setError(null);

    let active = true;
    void (async () => {
      try {
        const res = await loomPersonalAssetsApi.list();
        if (!active) return;
        setSpaces(res.spaces.map((sp) => ({ id: sp.id, name: sp.name })));
        if (typeof res.settings?.autoAnalyzeOnSave === "boolean") {
          setAutoAnalyze(res.settings.autoAnalyzeOnSave);
        }
        const matched = res.assets.find(
          (item) =>
            !item.deletedAt &&
            matchesProjectScope(item.source?.projectId, request.agentId) &&
            ((currentDraft.nodeId && item.source?.nodeId === currentDraft.nodeId) ||
              (currentDraft.sourcePath && item.source?.filename === currentDraft.sourcePath)),
        );
        if (matched) {
          setExistingAsset(matched);
          setName(matched.name || currentDraft.name);
          setStyle(matched.style ?? "");
          setUsage(matched.usage ?? "");
          setSpaceId(matched.spaceId && matched.spaceId !== "default" ? matched.spaceId : "");
          setTagsText(matched.tags.join(", "));
          setDescription(matched.description ?? "");
          setRating(matched.rating ?? 0);
        }
      } catch {
        // Keep form defaults when personal asset list is unavailable.
      }
    })();

    if (
      currentDraft.text === undefined &&
      currentDraft.previewUrl &&
      (modality === "doc" || modality === "code" || modality === "table") &&
      currentDraft.mime !== "application/pdf"
    ) {
      void (async () => {
        try {
          const res = await fetch(currentDraft.previewUrl!, { credentials: "include" });
          if (!active || !res.ok) return;
          const content = await res.text();
          if (active && content) {
            setTextPreview(content.slice(0, 40_000));
          }
        } catch {
          // Non-critical preview fetch fallback.
        }
      })();
    }

    return () => {
      active = false;
    };
  }, [modality, request]);

  if (!request || !draft) return null;

  const previewSrc = draft.previewUrl || draft.url;
  const stageMode: AssetPreviewStageMode = modality === "image" && previewSrc ? "image" : "framed";

  const extLabel = (() => {
    const match = /\.([a-zA-Z0-9]{1,8})$/.exec((draft.filename || draft.name).trim());
    return match?.[1]?.toUpperCase() || draft.kind.toUpperCase();
  })();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const targetName = name.trim() || draft.name;
      const trimmedStyle = style.trim();
      const trimmedUsage = usage.trim();
      const trimmedDesc = description.trim();
      const tags = tagsText
        .split(/[,\uFF0C\u3001\s]+/)
        .map((item) => item.trim())
        .filter(Boolean);
      const skipAutoAnalyze = !autoAnalyze;
      const normalizedPath = draft.sourcePath?.trim().replace(/\\/g, "/").replace(/^\/+/, "") || "";
      const nodeId = draft.nodeId?.trim() || undefined;

      let saved: LoomPersonalAsset;
      if (draft.text !== undefined) {
        saved = await loomPersonalAssetsApi.create({
          name: targetName,
          kind: draft.kind,
          content: draft.text,
          filename: draft.filename || `${targetName}.md`,
          mime: draft.mime || "text/markdown",
          source: {
            projectId: request.agentId,
            filename: normalizedPath || draft.filename,
            ...(nodeId ? { nodeId } : {}),
          },
          ...(trimmedStyle ? { style: trimmedStyle } : {}),
          ...(trimmedUsage ? { usage: trimmedUsage } : {}),
          ...(spaceId ? { spaceId } : {}),
          ...(tags.length > 0 ? { tags } : {}),
          ...(trimmedDesc ? { description: trimmedDesc } : {}),
          ...(rating > 0 ? { rating } : {}),
          skipAutoAnalyze,
        });
      } else if (draft.kind === "slides" && normalizedPath) {
        const { content } = await loomPersonalAssetsApi.readWorkspaceTextFile(
          request.agentId,
          normalizedPath,
        );
        saved = await loomPersonalAssetsApi.create({
          name: targetName,
          kind: "slides",
          content,
          filename: draft.filename || normalizedPath.split("/").pop() || "presentation.html",
          mime: "text/html",
          source: {
            projectId: request.agentId,
            filename: normalizedPath,
            ...(nodeId ? { nodeId } : {}),
          },
          ...(trimmedStyle ? { style: trimmedStyle } : {}),
          ...(trimmedUsage ? { usage: trimmedUsage } : {}),
          ...(spaceId ? { spaceId } : {}),
          ...(tags.length > 0 ? { tags } : {}),
          ...(trimmedDesc ? { description: trimmedDesc } : {}),
          ...(rating > 0 ? { rating } : {}),
          skipAutoAnalyze,
        });
      } else if (normalizedPath) {
        saved = await loomPersonalAssetsApi.saveFromWorkspace({
          agentId: request.agentId,
          path: normalizedPath,
          name: targetName,
          ...(spaceId ? { spaceId } : {}),
          ...(nodeId ? { nodeId } : {}),
          skipAutoAnalyze,
        });
        const targetSpaceId = spaceId || "default";
        const needsPatch =
          saved.name !== targetName ||
          (saved.spaceId || "default") !== targetSpaceId ||
          (saved.style ?? "") !== trimmedStyle ||
          (saved.usage ?? "") !== trimmedUsage ||
          (saved.description ?? "") !== trimmedDesc ||
          (saved.rating ?? 0) !== rating ||
          saved.tags.join(",") !== tags.join(",");
        if (needsPatch) {
          saved = await loomPersonalAssetsApi.patch(saved.id, {
            revision: saved.revision,
            name: targetName,
            spaceId: targetSpaceId,
            style: trimmedStyle,
            usage: trimmedUsage,
            description: trimmedDesc,
            tags,
            rating,
          });
        }
      } else if (draft.url) {
        const response = await fetch(draft.url);
        if (!response.ok) {
          throw new Error(`Failed to fetch asset (${response.status})`);
        }
        const blob = await response.blob();
        const mime =
          draft.mime && draft.mime !== "application/octet-stream"
            ? draft.mime
            : blob.type || "application/octet-stream";
        const base64 = bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
        saved = await loomPersonalAssetsApi.create({
          name: targetName,
          kind: draft.kind,
          base64,
          filename: draft.filename || "asset",
          mime,
          source: {
            projectId: request.agentId,
            ...(normalizedPath ? { filename: normalizedPath } : {}),
            ...(nodeId ? { nodeId } : {}),
            ...(/^https?:\/\//i.test(draft.url) ? { url: draft.url } : {}),
          },
          ...(trimmedStyle ? { style: trimmedStyle } : {}),
          ...(trimmedUsage ? { usage: trimmedUsage } : {}),
          ...(spaceId ? { spaceId } : {}),
          ...(tags.length > 0 ? { tags } : {}),
          ...(trimmedDesc ? { description: trimmedDesc } : {}),
          ...(rating > 0 ? { rating } : {}),
          skipAutoAnalyze,
        });
      } else {
        throw new Error(t`Failed to save to Library. Please try again later.`);
      }

      window.dispatchEvent(
        new CustomEvent("loom:personal-asset-saved", {
          detail: {
            ok: true,
            assetId: saved.id,
            name: saved.name || targetName,
            agentId: request.agentId,
          },
        }),
      );
      toast.success(t`Saved "${saved.name || targetName}" to Library`);
      onClose(true);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t`Failed to save to Library. Please try again later.`,
      );
    } finally {
      setSaving(false);
    }
  };

  const renderStageContent = (inFullscreen = false) => {
    if (modality === "image" && previewSrc) {
      return (
        <img
          src={previewSrc}
          alt={name || draft.name}
          draggable={false}
          onLoad={(e) => {
            const el = e.currentTarget;
            if (el.naturalWidth > 0 && el.naturalHeight > 0) {
              setNaturalDim({ w: el.naturalWidth, h: el.naturalHeight });
            }
          }}
          className={
            inFullscreen
              ? "block max-h-[88vh] max-w-[90vw] rounded-xl object-contain shadow-[0_24px_64px_rgba(0,0,0,0.45)]"
              : "block max-h-[min(520px,64vh)] w-auto max-w-full object-contain"
          }
        />
      );
    }
    if (modality === "video" && previewSrc) {
      return (
        <video
          src={previewSrc}
          controls
          playsInline
          className="max-h-[min(520px,64vh)] max-w-full rounded-2xl bg-black shadow-[0_18px_48px_rgba(20,21,24,0.16)] ring-1 ring-border/40"
        >
          <track kind="captions" />
        </video>
      );
    }
    if (modality === "audio" && previewSrc) {
      return (
        <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-2xl border border-border/50 bg-card/95 p-7 shadow-[0_16px_44px_rgba(20,21,24,0.10)] backdrop-blur-md">
          <div className="flex size-14 items-center justify-center rounded-2xl bg-muted text-foreground">
            <Headphones className="size-6" />
          </div>
          <div className="text-center">
            <p className="text-body font-semibold text-foreground">{name || draft.name}</p>
            {draft.size ? (
              <p className="mt-0.5 font-mono text-label text-muted-foreground">
                {extLabel} · {formatAssetBytes(draft.size)}
              </p>
            ) : null}
          </div>
          <audio src={previewSrc} controls className="w-full">
            <track kind="captions" />
          </audio>
        </div>
      );
    }
    if ((modality === "webpage" || modality === "presentation") && previewSrc) {
      return (
        <iframe
          src={previewSrc}
          title={name || draft.name}
          sandbox="allow-scripts allow-same-origin"
          className="h-[min(520px,64vh)] w-full rounded-xl border border-border bg-background"
        />
      );
    }
    if (textPreview !== null) {
      return (
        <div className="rk-scroll h-[min(520px,64vh)] w-full overflow-auto rounded-xl border border-border bg-card p-5">
          <pre className="whitespace-pre-wrap break-words font-mono text-body-sm leading-relaxed text-foreground">
            {textPreview}
          </pre>
        </div>
      );
    }
    return (
      <div className="flex w-full max-w-md flex-col items-center gap-3 rounded-2xl border border-border/50 bg-card/95 px-8 py-9 text-center shadow-[0_16px_44px_rgba(20,21,24,0.08)]">
        <div className="flex size-12 items-center justify-center rounded-2xl bg-muted text-foreground">
          {modality === "code" ? <FileCode2 className="size-5" /> : <FileText className="size-5" />}
        </div>
        <p className="max-w-xs break-words text-body font-semibold text-foreground">
          {name || draft.name}
        </p>
        <p className="font-mono text-label text-muted-foreground">
          {draft.filename}
          {draft.size ? ` · ${formatAssetBytes(draft.size)}` : ""}
        </p>
      </div>
    );
  };

  const subtitleSpecs = [
    naturalDim ? `${naturalDim.w} × ${naturalDim.h}` : "",
    draft.size ? formatAssetBytes(draft.size) : "",
    extLabel,
  ].filter(Boolean);

  return (
    <LoomAssetPreviewModal
      open
      itemKey={request.draftId}
      title={t`Save to Personal Library`}
      subtitleSpecs={subtitleSpecs}
      categoryBadge={t`Save Form`}
      stageBadgeLeft={extLabel}
      stageBadgeRight={naturalDim ? `${naturalDim.w} × ${naturalDim.h}` : undefined}
      stageMode={stageMode}
      allowZoom={modality === "image" && Boolean(previewSrc)}
      allowFullscreen={modality === "image" && Boolean(previewSrc)}
      onClose={() => {
        if (!saving) onClose(false);
      }}
      stageContent={renderStageContent(false)}
      fullscreenContent={modality === "image" && previewSrc ? renderStageContent(true) : undefined}
      footerLeft={t`Saved items can be reused anytime from Library in the left sidebar`}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3.5">
        <AssetEditorialCard
          title={t`Asset Details`}
          action={
            <div className="flex items-center gap-0.5">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  aria-label={t`${star} stars`}
                  onClick={() => setRating((prev) => (prev === star ? 0 : star))}
                  className="p-0.5 text-muted-foreground transition-colors hover:text-foreground"
                >
                  <Star
                    className={`size-3.5 ${star <= rating ? "fill-amber-400 text-amber-500" : ""}`}
                  />
                </button>
              ))}
            </div>
          }
        >
          <div className="flex flex-col gap-2.5">
            <label className="flex flex-col gap-1">
              <span className="text-caption font-medium text-muted-foreground">{t`Asset Name`}</span>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={existingAsset?.name || draft.name}
                className="rounded-lg border border-input bg-transparent px-3 py-1.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30 dark:bg-input/30"
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-caption font-medium text-muted-foreground">{t`Visual Style`}</span>
                <input
                  type="text"
                  value={style}
                  onChange={(e) => setStyle(e.target.value)}
                  placeholder={t`e.g. Minimal · UI`}
                  className="rounded-lg border border-input bg-transparent px-3 py-1.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30 dark:bg-input/30"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-caption font-medium text-muted-foreground">{t`Intended Use`}</span>
                <input
                  type="text"
                  value={usage}
                  onChange={(e) => setUsage(e.target.value)}
                  placeholder={t`e.g. UI Reference · Bug Report`}
                  className="rounded-lg border border-input bg-transparent px-3 py-1.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30 dark:bg-input/30"
                />
              </label>
            </div>

            {spaces.length > 0 ? (
              <div className="flex flex-col gap-1">
                <span className="text-caption font-medium text-muted-foreground">{t`Save to Space`}</span>
                <OptionSelect
                  aria-label={t`Save to Space`}
                  value={spaceId || "__default__"}
                  options={[
                    { value: "__default__", label: t`Default Space` },
                    ...spaces.map((sp) => ({ value: sp.id, label: sp.name })),
                  ]}
                  onValueChange={(next) => setSpaceId(next === "__default__" ? "" : next)}
                />
              </div>
            ) : null}

            <label className="flex flex-col gap-1">
              <span className="text-caption font-medium text-muted-foreground">
                {t`Tags (comma-separated)`}
              </span>
              <input
                type="text"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder={t`screenshot, UI reference, todo`}
                className="rounded-lg border border-input bg-transparent px-3 py-1.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30 dark:bg-input/30"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-caption font-medium text-muted-foreground">{t`Notes / Description`}</span>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t`Note the context or ideas for this screenshot to find it later…`}
                className="rounded-lg border border-input bg-transparent px-3 py-1.5 text-body-sm text-foreground outline-none transition-colors focus:border-ring focus:ring-3 focus:ring-ring/30 dark:bg-input/30"
              />
            </label>

            <div className="flex items-center gap-2 pt-0.5">
              <Checkbox
                id={autoAnalyzeId}
                checked={autoAnalyze}
                onCheckedChange={(checked) => setAutoAnalyze(Boolean(checked))}
              />
              <label htmlFor={autoAnalyzeId} className="cursor-pointer text-label text-foreground">
                {t`Auto-run AI analysis after saving (generates tags & visual prompts)`}
              </label>
            </div>
          </div>
        </AssetEditorialCard>

        <InlineFieldError message={error ? humanizeUiError(error) : null} />

        <div className="flex flex-col gap-2">
          <AssetPrimaryButton type="submit" disabled={saving}>
            {saving ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : (
              <BookmarkPlus className="size-4" />
            )}
            <span>{saving ? t`Saving to Library…` : t`Save to Library`}</span>
          </AssetPrimaryButton>
          <AssetSecondaryButton disabled={saving} onClick={() => onClose(false)} className="w-full">
            <span>{t`Cancel`}</span>
          </AssetSecondaryButton>
        </div>
      </form>
    </LoomAssetPreviewModal>
  );
}
