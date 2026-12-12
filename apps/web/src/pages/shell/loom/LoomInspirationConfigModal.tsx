import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { DailyReportKind, DailyReportSourceInfo } from "@designpod/canvas-contracts/inspiration";
import { ListSearchInput, Switch } from "@designpod/ui-web";
import { Check, LoaderCircle, Search, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { loomInspirationApi } from "../../../lib/loom/loom-api-client";
import { LoomNewsSourceIcon } from "./LoomNewsSourceIcon";

const SCHEDULE_PREF_KEY = "loom:daily-report-schedule-pref";

interface SchedulePref {
  time: "08:30" | "09:00" | "12:00" | "18:00";
  freq: "每天" | "工作日" | "每周一/三/五";
}

const TIME_OPTIONS = ["08:30", "09:00", "12:00", "18:00"] as const;

const FREQ_OPTIONS: readonly { label: MessageDescriptor; value: SchedulePref["freq"] }[] = [
  { label: msg`Daily`, value: "每天" },
  { label: msg`Weekdays`, value: "工作日" },
  { label: msg`Mon/Wed/Fri`, value: "每周一/三/五" },
];

const FREQ_SHORT_LABELS: Record<SchedulePref["freq"], MessageDescriptor> = {
  每天: msg`Daily`,
  工作日: msg`Weekdays`,
  "每周一/三/五": msg`Mon/Wed/Fri`,
};

function loadSchedulePref(): SchedulePref {
  try {
    const raw = window.localStorage.getItem(SCHEDULE_PREF_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SchedulePref>;
      const time =
        parsed.time === "08:30" ||
        parsed.time === "09:00" ||
        parsed.time === "12:00" ||
        parsed.time === "18:00"
          ? parsed.time
          : "08:30";
      const freq =
        parsed.freq === "每天" || parsed.freq === "工作日" || parsed.freq === "每周一/三/五"
          ? parsed.freq
          : "每天";
      return { time, freq };
    }
  } catch {
    // ignore
  }
  return { time: "08:30", freq: "每天" };
}

function saveSchedulePref(pref: SchedulePref): void {
  try {
    window.localStorage.setItem(SCHEDULE_PREF_KEY, JSON.stringify(pref));
  } catch {
    // ignore
  }
}

export function LoomInspirationConfigModal({
  open,
  onClose,
  onUpdated,
}: {
  open: boolean;
  reportKind?: DailyReportKind | undefined;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const { t, i18n } = useLingui();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [autoEnabled, setAutoEnabled] = useState(true);
  const [schedulePref, setSchedulePref] = useState<SchedulePref>(() => loadSchedulePref());
  const [sourceFilter, setSourceFilter] = useState("");
  const [sourceCategoryTab, setSourceCategoryTab] = useState<"all" | DailyReportKind>("all");
  const [allDailySources, setAllDailySources] = useState<DailyReportSourceInfo[]>([]);
  const [draftEnabledMap, setDraftEnabledMap] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setSourceFilter("");
    Promise.all([
      loomInspirationApi.getDailyReportSettings().catch(() => ({ enabled: true, byKind: {} })),
      loomInspirationApi.getDailyReportSources("design"),
      loomInspirationApi.getDailyReportSources("ai"),
    ])
      .then(([settings, designRes, aiRes]) => {
        if (cancelled) return;
        setAutoEnabled(settings.enabled !== false);
        setSchedulePref(loadSchedulePref());
        const combined = [...designRes.sources, ...aiRes.sources];
        setAllDailySources(combined);
        const map: Record<string, boolean> = {};
        for (const src of combined) {
          map[src.id] = src.enabled;
        }
        setDraftEnabledMap(map);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, open]);

  const filteredSources = useMemo(() => {
    const q = sourceFilter.trim().toLowerCase();
    return allDailySources.filter((src) => {
      if (sourceCategoryTab !== "all" && src.category !== sourceCategoryTab) return false;
      if (!q) return true;
      return (
        src.name.toLowerCase().includes(q) ||
        (src.domain ?? "").toLowerCase().includes(q) ||
        src.id.toLowerCase().includes(q)
      );
    });
  }, [allDailySources, sourceCategoryTab, sourceFilter]);

  const selectedCount = useMemo(
    () => allDailySources.filter((s) => draftEnabledMap[s.id]).length,
    [allDailySources, draftEnabledMap],
  );

  if (!open) return null;

  const handleSelectVisibleSources = (checked: boolean) => {
    setDraftEnabledMap((prev) => {
      const next = { ...prev };
      for (const src of filteredSources) {
        next[src.id] = checked;
      }
      return next;
    });
  };

  const handleSaveDailyConfig = async () => {
    if (saving) return;
    setSaving(true);
    try {
      saveSchedulePref(schedulePref);
      const designMap: Record<string, boolean> = {};
      const aiMap: Record<string, boolean> = {};
      for (const src of allDailySources) {
        const val = Boolean(draftEnabledMap[src.id]);
        if (src.category === "design") designMap[src.id] = val;
        else aiMap[src.id] = val;
      }
      await Promise.all([
        loomInspirationApi.updateDailyReportSettings({ enabled: autoEnabled }),
        loomInspirationApi.setDailyReportSources({ kind: "design", sources: designMap }),
        loomInspirationApi.setDailyReportSources({ kind: "ai", sources: aiMap }),
      ]);
      onUpdated();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const shortFreq = i18n._(FREQ_SHORT_LABELS[schedulePref.freq]);

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="daily-config-modal-title"
      className="fixed inset-0 z-[var(--z-modal,60)] flex items-center justify-center p-6"
    >
      {/* Click-outside Frosted Backdrop */}
      <button
        type="button"
        aria-label={t`Close configuration dialog`}
        tabIndex={-1}
        onClick={onClose}
        className="fixed inset-0 bg-foreground/20 backdrop-blur-sm"
      />

      {/* Centered Editorial Configuration Modal */}
      <section className="relative z-10 flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-[16px] border border-border/80 bg-dialog shadow-[0_18px_40px_rgba(20,21,24,0.12),0_2px_6px_rgba(20,21,24,0.04)]">
        {/* Modal Header */}
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-border/50 px-6 pt-4 pb-3.5">
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-2">
              <h2
                id="daily-config-modal-title"
                className="text-[18px] leading-[24px] font-semibold tracking-[-0.27px] text-foreground"
              >
                {t`Daily Report Content & Sources`}
              </h2>
              {saving ? (
                <LoaderCircle className="size-3.5 animate-spin text-muted-foreground" />
              ) : null}
            </div>
            <p className="text-label leading-[18px] text-muted-foreground">
              {t`Customize your daily design briefing cadence and curate global design & AI media sources`}
            </p>
          </div>

          <button
            type="button"
            aria-label={t`Close configuration dialog`}
            onClick={onClose}
            className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors duration-120 hover:bg-muted hover:text-foreground"
          >
            <X className="size-[18px]" aria-hidden="true" />
          </button>
        </header>

        {/* Modal Body */}
        <div className="rk-scroll flex-1 overflow-y-auto px-6 py-4">
          {loading ? (
            <div className="flex items-center justify-center py-16 text-body-sm text-muted-foreground">
              <LoaderCircle className="mr-2 size-4 animate-spin" />
              <span>{t`Loading source configuration…`}</span>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {/* 1. Editorial Schedule Panel (Clean Mist Surface + Inline Segmented Controls) */}
              <div className="flex flex-col gap-3 rounded-2xl border border-border/50 bg-background/80 p-3.5 dark:bg-secondary/40">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex flex-col gap-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-body leading-[20px] font-semibold tracking-[-0.14px] text-foreground">
                        {t`Auto-generate daily briefing`}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-card px-2.5 py-0.5 transition-opacity duration-120 ${
                          autoEnabled ? "opacity-100" : "opacity-55"
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`size-1.5 rounded-full ${
                            autoEnabled ? "bg-success" : "bg-muted-foreground/50"
                          }`}
                        />
                        <span className="font-mono text-label leading-[18px] text-foreground tabular-nums">
                          {autoEnabled ? `${shortFreq} ${schedulePref.time}` : t`Paused`}
                        </span>
                      </span>
                    </div>
                    <p className="text-label leading-[18px] text-muted-foreground">
                      {t`Automatically aggregate selected feeds on schedule and summarize top design & AI highlights`}
                    </p>
                  </div>

                  <Switch
                    checked={autoEnabled}
                    aria-label={t`Enable automatic daily briefing`}
                    onCheckedChange={(checked) => setAutoEnabled(checked)}
                  />
                </div>

                {/* Unified Segmented Time & Frequency Controls */}
                <div
                  className={`flex flex-wrap items-center justify-between gap-4 border-t border-border/50 pt-3 transition-opacity duration-120 ${
                    autoEnabled ? "" : "pointer-events-none opacity-45"
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <span className="text-label leading-[16px] font-medium text-muted-foreground">
                      {t`Delivery time`}
                    </span>
                    <fieldset
                      aria-label={t`Delivery time`}
                      className="m-0 inline-flex items-center gap-0.5 rounded-full border border-border/60 bg-card p-0.5"
                    >
                      {TIME_OPTIONS.map((optTime) => {
                        const active = schedulePref.time === optTime;
                        return (
                          <button
                            key={optTime}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setSchedulePref((p) => ({ ...p, time: optTime }))}
                            className={`rounded-full px-3 py-1 font-mono text-label leading-[18px] tabular-nums transition-colors duration-120 ${
                              active
                                ? "bg-primary text-primary-foreground"
                                : "text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {optTime}
                          </button>
                        );
                      })}
                    </fieldset>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <span className="text-label leading-[16px] font-medium text-muted-foreground">
                      {t`Frequency`}
                    </span>
                    <fieldset
                      aria-label={t`Frequency`}
                      className="m-0 inline-flex items-center gap-0.5 rounded-full border border-border/60 bg-card p-0.5"
                    >
                      {FREQ_OPTIONS.map((opt) => {
                        const active = schedulePref.freq === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setSchedulePref((p) => ({ ...p, freq: opt.value }))}
                            className={`rounded-full px-3 py-1 text-label leading-[16px] font-medium transition-colors duration-120 ${
                              active
                                ? "bg-primary text-primary-foreground"
                                : "text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {i18n._(opt.label)}
                          </button>
                        );
                      })}
                    </fieldset>
                  </div>
                </div>
              </div>

              {/* 2. Curated Sources Section */}
              <div className="flex flex-col gap-3">
                {/* Sources Toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-2">
                      <span className="text-body leading-[20px] font-semibold tracking-[-0.14px] text-foreground">
                        {t`Curated Feeds`}
                      </span>
                      <span className="font-mono text-label leading-[18px] text-muted-foreground tabular-nums">
                        {selectedCount} / {allDailySources.length}
                      </span>
                    </div>

                    <div
                      role="tablist"
                      aria-label={t`Feed categories`}
                      className="inline-flex items-center gap-0.5 rounded-full bg-background p-0.5 dark:bg-secondary/75"
                    >
                      {(
                        [
                          { id: "all", label: t`All` },
                          { id: "design", label: t`Design` },
                          { id: "ai", label: t`AI` },
                        ] as const
                      ).map((tab) => {
                        const active = sourceCategoryTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            onClick={() => setSourceCategoryTab(tab.id)}
                            className={`rounded-full px-3 py-1 text-label leading-[16px] font-medium transition-colors duration-120 ${
                              active
                                ? "bg-card text-foreground shadow-xs"
                                : "text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {tab.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <ListSearchInput
                      query={sourceFilter}
                      setQuery={setSourceFilter}
                      label={t`Filter feeds`}
                      placeholder={t`Filter sources...`}
                      shape="pill"
                      size="sm"
                      surface="card"
                      className="w-44"
                    />
                    <button
                      type="button"
                      onClick={() => handleSelectVisibleSources(true)}
                      className="rounded-full px-2.5 py-1 text-label leading-[16px] font-medium text-muted-foreground transition-colors duration-120 hover:bg-background hover:text-foreground dark:hover:bg-secondary"
                    >
                      {t`Select all`}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectVisibleSources(false)}
                      className="rounded-full px-2.5 py-1 text-label leading-[16px] font-medium text-muted-foreground transition-colors duration-120 hover:bg-background hover:text-foreground dark:hover:bg-secondary"
                    >
                      {t`Clear`}
                    </button>
                  </div>
                </div>

                {/* 3-Column Editorial Brand Source Grid */}
                {filteredSources.length === 0 ? (
                  <div className="flex items-center justify-center rounded-xl border border-border/50 bg-background/50 py-10 text-label text-muted-foreground">
                    {t`No matching feeds`}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {filteredSources.map((src) => {
                      const checked = Boolean(draftEnabledMap[src.id]);
                      return (
                        <button
                          key={src.id}
                          type="button"
                          aria-pressed={checked}
                          onClick={() =>
                            setDraftEnabledMap((prev) => ({ ...prev, [src.id]: !prev[src.id] }))
                          }
                          className={`flex w-full items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                            checked
                              ? "border-border/80 bg-card hover:border-foreground/30"
                              : "border-border/40 bg-background/40 opacity-65 hover:border-border/70 hover:opacity-95 dark:bg-secondary/30"
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-3">
                            <LoomNewsSourceIcon
                              id={src.id}
                              name={src.name}
                              mark={src.mark}
                              bg={src.bg}
                              fg={src.fg}
                              className="size-8 shrink-0"
                            />
                            <span className="flex min-w-0 flex-col">
                              <span className="truncate text-body leading-[20px] font-semibold tracking-[-0.14px] text-foreground">
                                {src.name}
                              </span>
                              {src.domain ? (
                                <span className="truncate font-mono text-label leading-[16px] text-muted-foreground">
                                  {src.domain}
                                </span>
                              ) : null}
                            </span>
                          </span>
                          <span
                            aria-hidden="true"
                            className={`flex size-[18px] shrink-0 items-center justify-center rounded-full transition-colors duration-120 ${
                              checked
                                ? "bg-primary text-primary-foreground"
                                : "border-[1.5px] border-muted-foreground/45 bg-transparent"
                            }`}
                          >
                            {checked ? <Check className="size-3" /> : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <footer className="flex shrink-0 items-center justify-between gap-4 border-t border-border/50 bg-background/60 px-6 py-4 dark:bg-secondary/30">
          <span className="text-label leading-[18px] text-muted-foreground">
            {autoEnabled
              ? t`${selectedCount} feeds enabled · Generates ${shortFreq} at ${schedulePref.time}`
              : t`${selectedCount} feeds enabled · Auto-generation paused`}
          </span>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-border/80 bg-card px-4 py-2 text-body-sm leading-[18px] font-medium text-foreground transition-colors duration-120 hover:bg-secondary"
            >
              {t`Cancel`}
            </button>
            <button
              type="button"
              disabled={saving || loading}
              onClick={() => void handleSaveDailyConfig()}
              className="inline-flex items-center gap-1.5 rounded-full bg-primary px-5 py-2 text-body-sm leading-[18px] font-medium text-primary-foreground shadow-xs transition-colors duration-120 hover:bg-primary/90 disabled:opacity-50"
            >
              {saving ? <LoaderCircle className="size-3.5 animate-spin" /> : null}
              <span>{t`Save Settings`}</span>
            </button>
          </div>
        </footer>
      </section>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
}
