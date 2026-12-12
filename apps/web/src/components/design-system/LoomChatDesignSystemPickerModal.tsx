import { useLingui } from "@lingui/react/macro";
import type { DesignSystemAssetSummary } from "@designpod/canvas-contracts/design-system";
import { ListSearchInput } from "@designpod/ui-web";
import { Check, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { loomDesignSystemsApi } from "../../lib/loom/loom-api-client";

export interface LoomChatDesignSystemPickerModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onSelect: (asset: DesignSystemAssetSummary) => Promise<void> | void;
}

type SourceTab = "all" | "custom" | "preset";
type ToneFilter = "all" | "light" | "dark";
const PAGE_BATCH = 36;

function swatchesOf(item: DesignSystemAssetSummary): readonly string[] {
  const raw =
    item.previewTheme?.dots && item.previewTheme.dots.length > 0
      ? item.previewTheme.dots
      : item.previewSwatches.map((s) => s.value);
  const valid = raw.filter((v) => /^#[0-9a-f]{3,8}$/i.test(v));
  return valid.length > 0 ? valid.slice(0, 4) : ["#141518", "#6C727B", "#F5F5F7", "#FFFFFF"];
}

export function LoomChatDesignSystemPickerModal({
  open,
  onClose,
  onSelect,
}: LoomChatDesignSystemPickerModalProps) {
  const { t } = useLingui();
  const [assets, setAssets] = useState<readonly DesignSystemAssetSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [sourceTab, setSourceTab] = useState<SourceTab>("all");
  const [toneFilter, setToneFilter] = useState<ToneFilter>("all");
  const [visibleLimit, setVisibleLimit] = useState(PAGE_BATCH);
  const [selectedId, setSelectedId] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSourceTab("all");
    setToneFilter("all");
    setVisibleLimit(PAGE_BATCH);
    setSelectedId("");
    setSubmitting(false);
    let active = true;
    setLoading(true);
    setError(null);
    void loomDesignSystemsApi
      .list()
      .then((res) => {
        if (!active) return;
        setAssets(res.assets);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : t`Failed to load design systems`);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, open]);

  const counts = useMemo(() => {
    let custom = 0;
    let preset = 0;
    for (const item of assets) {
      if (item.isPreset) preset += 1;
      else custom += 1;
    }
    return { all: assets.length, custom, preset };
  }, [assets]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return assets.filter((item) => {
      if (sourceTab === "custom" && item.isPreset) return false;
      if (sourceTab === "preset" && !item.isPreset) return false;
      const isDark =
        item.previewTheme?.isDark ??
        /dark|暗黑/i.test(`${item.materialArchetype} ${item.tags.join(" ")}`);
      if (toneFilter === "dark" && !isDark) return false;
      if (toneFilter === "light" && isDark) return false;
      if (!q) return true;
      return `${item.name} ${item.description} ${item.displayFont} ${item.materialArchetype} ${item.tags.join(" ")}`
        .toLowerCase()
        .includes(q);
    });
  }, [assets, query, sourceTab, toneFilter]);

  useEffect(() => {
    setVisibleLimit(PAGE_BATCH);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [query, sourceTab, toneFilter]);

  const visible = useMemo(() => filtered.slice(0, visibleLimit), [filtered, visibleLimit]);
  const hasMore = visible.length < filtered.length;

  useEffect(() => {
    if (!open || !hasMore) return;
    const root = scrollContainerRef.current;
    const sentinel = sentinelRef.current;
    if (!root || !sentinel || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleLimit((prev) => Math.min(filtered.length, prev + PAGE_BATCH));
        }
      },
      { root, rootMargin: "320px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [filtered.length, hasMore, open, visibleLimit]);

  const selectedAsset = useMemo(
    () => assets.find((item) => item.id === selectedId) ?? null,
    [assets, selectedId],
  );

  if (!open) return null;

  const handleConfirm = async (asset: DesignSystemAssetSummary | null) => {
    if (!asset || submitting) return;
    setSubmitting(true);
    try {
      await onSelect(asset);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t`Choose design system`}
      className="pointer-events-auto fixed inset-0 z-[120] flex items-center justify-center bg-black/35 p-6 backdrop-blur-xs"
      onWheel={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-[min(680px,calc(100vh-56px))] w-[min(1000px,calc(100vw-48px))] flex-col overflow-hidden rounded-[24px] border border-border bg-card px-6 pt-6 pb-5 shadow-[0_20px_60px_rgba(20,21,24,0.14)]">
        <header className="flex items-center justify-between pb-4">
          <h2 className="text-[18px] leading-6 font-semibold tracking-[-0.015em] text-foreground">
            {t`Choose design system`}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t`Close design system picker`}
            className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors duration-120 hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </header>

        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-3">
          <div
            className="inline-flex items-center gap-1 rounded-full bg-muted/80 p-1"
            role="tablist"
            aria-label={t`Design system source`}
          >
            {(
              [
                { id: "all", label: t`All (${counts.all})` },
                { id: "custom", label: t`Extracted (${counts.custom})` },
                { id: "preset", label: t`Official (${counts.preset})` },
              ] as const
            ).map((tab) => {
              const active = sourceTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSourceTab(tab.id)}
                  className={`h-7 rounded-full px-3 text-body-sm font-medium tabular-nums transition-colors duration-120 ${
                    active
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <ListSearchInput
            query={query}
            setQuery={setQuery}
            label={t`Search design systems`}
            placeholder={t`Search design systems…`}
            shape="pill"
            size="default"
            surface="muted"
            autoFocus
            className="w-[260px] max-w-full"
          />
        </div>

        <div className="flex items-center gap-2 pt-3 pb-2" role="tablist" aria-label={t`Filter by tone`}>
          {(
            [
              { id: "all", label: t`All` },
              { id: "light", label: t`Light` },
              { id: "dark", label: t`Dark` },
            ] as const
          ).map((chip) => {
            const active = toneFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setToneFilter(chip.id)}
                className={`h-7 rounded-full px-3 text-label font-medium transition-colors duration-120 ${
                  active
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>

        <div
          ref={scrollContainerRef}
          onScroll={(event) => {
            if (!hasMore) return;
            const el = event.currentTarget;
            if (el.scrollTop + el.clientHeight >= el.scrollHeight - 360) {
              setVisibleLimit((prev) => Math.min(filtered.length, prev + PAGE_BATCH));
            }
          }}
          className="rk-scroll min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-1 pt-2 pb-4"
        >
          {loading ? (
            <div className="grid h-full place-items-center text-body-sm text-muted-foreground">
              {t`Loading design systems…`}
            </div>
          ) : error ? (
            <div className="rounded-xl bg-destructive/10 px-4 py-3 text-body-sm text-destructive">
              {error}
            </div>
          ) : visible.length === 0 ? (
            <div className="grid h-full place-items-center text-body-sm text-muted-foreground">
              {t`No matching design systems`}
            </div>
          ) : (
            <div className="grid grid-cols-2 content-start items-start gap-x-4 gap-y-5 sm:grid-cols-3 lg:grid-cols-4">
              {visible.map((item) => {
                const checked = selectedId === item.id;
                const dots = swatchesOf(item);
                const bg = item.previewTheme?.background || "#F5F5F7";
                const ink = item.previewTheme?.ink || "#141518";
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId((cur) => (cur === item.id ? "" : item.id))}
                    onDoubleClick={() => void handleConfirm(item)}
                    className="group block w-full min-w-0 text-left focus-visible:outline-none"
                  >
                    <div
                      className={`relative h-0 w-full overflow-hidden rounded-[12px] border pb-[62.5%] transition-all duration-140 ${
                        checked
                          ? "border-primary ring-1 ring-primary"
                          : "border-border group-hover:-translate-y-0.5 group-hover:border-foreground/30 group-hover:shadow-[0_8px_20px_rgba(20,21,24,0.08)]"
                      }`}
                      style={{ backgroundColor: bg }}
                    >
                      {item.coverImageUrl ? (
                        <img
                          src={item.coverImageUrl}
                          alt={item.name}
                          loading="lazy"
                          className="absolute inset-0 h-full w-full object-cover object-top"
                        />
                      ) : (
                        <div
                          className="absolute inset-0 flex h-full w-full items-center justify-center text-[30px] font-semibold tracking-[-0.04em]"
                          style={{
                            color: ink,
                            fontFamily: `"${item.displayFont}", sans-serif`,
                          }}
                        >
                          Aa
                        </div>
                      )}
                      {checked ? (
                        <span className="absolute top-2 right-2 flex size-5.5 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm">
                          <Check className="size-3" />
                        </span>
                      ) : null}
                    </div>
                    <span className="mt-2 block truncate px-0.5 text-body-sm leading-[18px] font-semibold text-foreground">
                      {item.name}
                    </span>
                    <div className="mt-1 flex items-center justify-between gap-2 px-0.5">
                      <span className="min-w-0 flex-1 truncate text-label leading-4 text-muted-foreground">
                        {item.displayFont}
                      </span>
                      <span className="flex shrink-0 items-center gap-1" aria-hidden="true">
                        {dots.map((hex, idx) => (
                          <span
                            key={`${item.id}:dot:${idx}`}
                            className="size-2.5 rounded-full border border-black/15"
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </span>
                    </div>
                  </button>
                );
              })}
              {hasMore ? (
                <div ref={sentinelRef} className="col-span-full h-4 w-full" aria-hidden="true" />
              ) : null}
            </div>
          )}
        </div>

        <footer className="flex items-center justify-end gap-2 border-t border-border pt-4">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-full bg-muted px-4.5 text-body-sm font-medium text-foreground transition-colors duration-120 hover:bg-muted/80"
          >
            {t`Cancel`}
          </button>
          <button
            type="button"
            disabled={!selectedAsset || submitting}
            onClick={() => void handleConfirm(selectedAsset)}
            className="h-9 rounded-full bg-primary px-5 text-body-sm font-medium text-primary-foreground transition-opacity duration-120 hover:opacity-90 disabled:cursor-default disabled:opacity-35"
          >
            {submitting ? t`Loading…` : t`Use design system`}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
