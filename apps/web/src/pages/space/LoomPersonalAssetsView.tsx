import { useLingui } from "@lingui/react/macro";
import type { LoomPersonalAsset, LoomPersonalAssetKind } from "@designpod/canvas-contracts/ipc";
import {
  Button,
  FailureStateCard,
  humanizeUiError,
  ListSearchInput,
  Spinner,
} from "@designpod/ui-web";
import { FileText, Image as ImageIcon, Search, Trash2, Upload, Video } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConfirm } from "../../components/ConfirmDialog";
import {
  DESIGNPOD_PERSONAL_ASSETS_CHANGED_EVENT,
  loomPersonalAssetsApi,
} from "../../lib/loom/loom-api-client";

function inferAssetKind(file: File): LoomPersonalAssetKind {
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";
  if (file.type.startsWith("audio/")) return "audio";
  if (file.type === "text/html") return "webpage";
  if (file.type.startsWith("text/") || /\.(md|txt|json)$/i.test(file.name)) return "text";
  return "file";
}

function fileToBase64(file: File): Promise<string> {
  return file.arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  });
}

/**
 * Unified Loom Personal Assets Library view integrated into /app/artifacts.
 * Connects directly to /api/loom/personal-assets and /api/loom/files/personal-asset/:id.
 */
export function LoomPersonalAssetsView() {
  const { t } = useLingui();
  const [assets, setAssets] = useState<readonly LoomPersonalAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await loomPersonalAssetsApi.list();
      setAssets(res.assets.filter((a) => !a.deletedAt && a.kind !== "folder"));
    } catch (err) {
      setError(err instanceof Error ? err.message : t`Failed to load personal assets`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const onChanged = () => {
      void load();
    };
    window.addEventListener(DESIGNPOD_PERSONAL_ASSETS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(DESIGNPOD_PERSONAL_ASSETS_CHANGED_EVENT, onChanged);
  }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return assets;
    return assets.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q) ||
        a.tags.some((tag) => tag.toLowerCase().includes(q)),
    );
  }, [assets, query]);

  async function handleUpload(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      for (const file of Array.from(files)) {
        const base64 = await fileToBase64(file);
        await loomPersonalAssetsApi.create({
          name: file.name,
          kind: inferAssetKind(file),
          filename: file.name,
          mime: file.type || "application/octet-stream",
          base64,
        });
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t`Failed to upload asset`);
    } finally {
      setUploading(false);
    }
  }

  const { confirm, dialog: confirmDialog } = useConfirm();

  async function handleDelete(asset: LoomPersonalAsset) {
    const ok = await confirm({
      title: t`Delete asset "${asset.name}"?`,
      description: t`This will permanently remove it from your personal assets and cannot be undone.`,
      confirmLabel: t`Delete`,
    });
    if (!ok) return;
    try {
      await loomPersonalAssetsApi.remove([asset.id]);
      setAssets((prev) => prev.filter((item) => item.id !== asset.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : t`Failed to delete asset`);
    }
  }

  return (
    <div className="rk-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-5">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <ListSearchInput
          query={query}
          setQuery={setQuery}
          label={t`Search personal assets`}
          placeholder={t`Search personal assets, tags, or descriptions…`}
          shape="pill"
          size="default"
          surface="card"
          className="w-72 max-w-full"
        />

        <div>
          <input
            ref={inputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              void handleUpload(e.target.files);
              e.target.value = "";
            }}
          />
          <Button
            size="sm"
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
            className="h-9 gap-1.5 rounded-full px-4 shadow-[0_4px_14px_rgba(20,21,24,0.12)]"
          >
            <Upload className="size-3.5" />
            <span>{uploading ? t`Uploading…` : t`Upload to personal library`}</span>
          </Button>
        </div>
      </div>

      {error ? (
        <FailureStateCard
          variant="bar"
          className="mb-4"
          error={error}
          reason={humanizeUiError(error)}
          onDismiss={() => setError(null)}
        />
      ) : null}

      {loading ? (
        <div className="grid flex-1 place-items-center text-body-sm text-muted-foreground">
          <Spinner aria-label={t`Loading assets…`} />
        </div>
      ) : filtered.length === 0 ? (
        <div className="grid flex-1 place-items-center py-16 text-center">
          <div className="max-w-sm">
            <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
              <ImageIcon className="size-5" />
            </div>
            <h2 className="text-body-lg font-semibold text-foreground">{t`No personal assets yet`}</h2>
            <p className="mt-1 text-body-sm text-muted-foreground">
              {t`Upload reference images, brand assets, or documents here to insert or reference them in any canvas.`}
            </p>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-4">
          {filtered.map((asset) => {
            const latestVersion = asset.versions.at(-1);
            const url = loomPersonalAssetsApi.fileUrl(asset.id, latestVersion?.id);
            const isImage = asset.kind === "image" || latestVersion?.mime.startsWith("image/");
            const isVideo = asset.kind === "video" || latestVersion?.mime.startsWith("video/");
            return (
              <div
                key={asset.id}
                className="group relative flex flex-col overflow-hidden rounded-2xl border border-border/80 bg-card shadow-[0_2px_10px_rgba(20,21,24,0.03)] transition-all hover:border-foreground/15 hover:shadow-[0_6px_20px_rgba(20,21,24,0.06)]"
              >
                <div className="relative flex h-40 items-center justify-center overflow-hidden bg-muted/40">
                  {isImage ? (
                    <img
                      src={url}
                      alt={asset.name}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                    />
                  ) : isVideo ? (
                    <Video className="size-8 text-muted-foreground" />
                  ) : (
                    <FileText className="size-8 text-muted-foreground" />
                  )}
                  <button
                    type="button"
                    aria-label={t`Delete ${asset.name}`}
                    onClick={() => void handleDelete(asset)}
                    className="absolute end-2 top-2 flex size-7 items-center justify-center rounded-full bg-card/90 text-muted-foreground opacity-0 shadow-xs backdrop-blur-sm transition-all hover:bg-destructive hover:text-destructive-foreground group-hover:opacity-100"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
                <div className="p-3.5">
                  <div className="truncate text-body-sm font-semibold text-foreground">
                    {asset.name}
                  </div>
                  {asset.description ? (
                    <p className="mt-0.5 line-clamp-2 text-label text-muted-foreground">
                      {asset.description}
                    </p>
                  ) : null}
                  {asset.tags.length > 0 ? (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {asset.tags.slice(0, 3).map((tag) => (
                        <span
                          key={tag}
                          className="rounded-full bg-muted px-2 py-0.5 text-caption text-muted-foreground"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {confirmDialog}
    </div>
  );
}
