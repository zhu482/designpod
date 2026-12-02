import type {
  DailyReportKind,
  DailyReportSourceInfo,
  PromptGallerySafetyResponse,
  PromptGallerySourceId,
  PromptGallerySourceInfo,
} from "@loom/contracts/inspiration";
import { Check, Loader2, Search, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { loomInspirationApi } from "../../../lib/loom/loom-api-client";

const SCHEDULE_PREF_KEY = "loom:daily-report-schedule-pref";

interface SchedulePref {
  time: "08:30" | "09:00" | "12:00" | "18:00";
  freq: "每天" | "工作日" | "每周一/三/五";
}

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
  mode,
  onClose,
  onUpdated,
}: {
  open: boolean;
  mode: "gallery" | "daily";
  reportKind?: DailyReportKind | undefined;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [gallerySources, setGallerySources] = useState<readonly PromptGallerySourceInfo[]>([]);
  const [safety, setSafety] = useState<PromptGallerySafetyResponse | null>(null);

  // Unified Daily Report config state (aligned with ai_ethereal_mist.html)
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
    if (mode === "gallery") {
      Promise.all([loomInspirationApi.getGallerySources(), loomInspirationApi.getSafety()])
        .then(([srcRes, safetyRes]) => {
          if (cancelled) return;
          setGallerySources(srcRes.sources);
          setSafety(safetyRes);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    } else {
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
    }
    return () => {
      cancelled = true;
    };
  }, [mode, open]);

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

  const toggleGallerySource = async (source: PromptGallerySourceId, enabled: boolean) => {
    setSaving(true);
    try {
      const res = await loomInspirationApi.setGallerySources({ sources: { [source]: enabled } });
      setGallerySources(res.sources);
      onUpdated();
    } finally {
      setSaving(false);
    }
  };

  const toggleShowSensitive = async (next: boolean) => {
    setSaving(true);
    try {
      const res = await loomInspirationApi.updateSafety({ showSensitive: next });
      setSafety(res);
      onUpdated();
    } finally {
      setSaving(false);
    }
  };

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

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={mode === "gallery" ? "画廊内容与来源配置" : "日报内容与来源配置"}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-foreground/35 p-6 backdrop-blur-sm"
    >
      {/* Ambient Ethereal Mist Glows */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-24 left-1/3 size-96 rounded-full bg-[#C7BEDB]/20 blur-3xl" />
        <div className="absolute bottom-0 right-1/3 size-96 rounded-full bg-[#F0B699]/15 blur-3xl" />
      </div>

      <section className="relative z-10 flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border/80 bg-card shadow-[0_24px_64px_rgba(20,21,24,0.20)]">
        {/* Modal Header */}
        <header className="flex shrink-0 items-center justify-between gap-4 border-b border-border/60 px-6 py-4">
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-2">
              <h2 className="text-[18px] font-semibold tracking-[-0.015em] text-foreground">
                {mode === "gallery" ? "画廊内容与来源配置" : "日报内容与来源配置"}
              </h2>
              {saving ? <Loader2 className="size-3.5 animate-spin text-muted-foreground" /> : null}
            </div>
            <p className="text-[12px] text-muted-foreground">
              {mode === "gallery"
                ? "管理灵感画廊图库来源与内容展示偏好"
                : "统一管理每日日报定时生成计划及设计与 AI 订阅源"}
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭弹窗"
            onClick={onClose}
            className="flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" strokeWidth={1.8} />
          </button>
        </header>

        {/* Modal Body */}
        <div className="rk-scroll flex-1 overflow-y-auto px-6 py-5">
          {loading ? (
            <div className="flex items-center justify-center py-14 text-body-sm text-muted-foreground">
              <Loader2 className="mr-2 size-4 animate-spin" />
              <span>正在加载来源配置…</span>
            </div>
          ) : mode === "gallery" ? (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="text-label font-medium text-muted-foreground">启用的图库来源</div>
                {gallerySources.map((src) => (
                  <label
                    key={src.source}
                    className="flex cursor-pointer items-center justify-between rounded-xl border border-border/60 bg-muted/35 px-3.5 py-2.5 transition-colors hover:bg-muted/60"
                  >
                    <div>
                      <div className="flex items-center gap-2 text-body-sm font-medium text-foreground">
                        <span>{src.label}</span>
                        {src.live ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-card px-2 py-0.5 text-[11px] text-[#2E9E5B]">
                            <span className="size-1.5 rounded-full bg-[#2E9E5B]" />
                            实时
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[11px] tabular-nums text-muted-foreground">
                        本地已收录 {src.count} 条
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={src.enabled}
                      onChange={(e) => void toggleGallerySource(src.source, e.target.checked)}
                      className="size-4 rounded border-border accent-primary"
                    />
                  </label>
                ))}
              </div>

              {safety ? (
                <div className="space-y-2 border-t border-border/50 pt-4">
                  <div className="text-label font-medium text-muted-foreground">安全与过滤</div>
                  <label className="flex cursor-pointer items-center justify-between rounded-xl border border-border/60 bg-muted/35 px-3.5 py-2.5">
                    <div>
                      <div className="text-body-sm font-medium text-foreground">显示敏感内容</div>
                      <div className="text-[11px] text-muted-foreground">
                        已手动隐藏 {safety.hidden.length} 条灵感
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={safety.showSensitive}
                      onChange={(e) => void toggleShowSensitive(e.target.checked)}
                      className="size-4 rounded border-border accent-primary"
                    />
                  </label>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="flex flex-col gap-6">
              {/* Section 1: Auto-Generation Toggle & Schedule Controls */}
              <div className="flex flex-col gap-4 rounded-xl border border-border/70 bg-muted/40 p-4">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex flex-col gap-0.5">
                    <div className="flex items-center gap-2">
                      <span className="text-[14px] font-semibold text-foreground">
                        启用每日日报自动生成
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-card px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                        <span
                          className={`size-1.5 rounded-full ${
                            autoEnabled ? "bg-[#2E9E5B]" : "bg-muted-foreground/45"
                          }`}
                        />
                        {autoEnabled
                          ? `${schedulePref.freq} ${schedulePref.time}`
                          : "已暂停"}
                      </span>
                    </div>
                    <span className="text-[12px] text-muted-foreground">
                      开启后将按下方计划自动聚合设计与 AI 订阅源并整理中文早报
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoEnabled}
                    onClick={() => setAutoEnabled((v) => !v)}
                    className={`relative flex h-6 w-11 shrink-0 items-center rounded-full px-0.5 transition-colors ${
                      autoEnabled ? "bg-primary" : "bg-muted-foreground/25"
                    }`}
                  >
                    <span
                      className={`size-5 rounded-full bg-card shadow-xs transition-transform ${
                        autoEnabled ? "translate-x-5" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>

                {/* Schedule Controls */}
                <div
                  className={`grid grid-cols-1 gap-4 border-t border-border/50 pt-3.5 transition-opacity sm:grid-cols-2 ${
                    autoEnabled ? "" : "pointer-events-none opacity-45"
                  }`}
                >
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[12px] font-medium text-muted-foreground">
                      每日生成时间
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(["08:30", "09:00", "12:00", "18:00"] as const).map((t) => {
                        const active = schedulePref.time === t;
                        return (
                          <button
                            key={t}
                            type="button"
                            onClick={() => setSchedulePref((p) => ({ ...p, time: t }))}
                            className={`rounded-full px-3 py-1 font-mono text-[12px] transition-colors ${
                              active
                                ? "bg-primary text-primary-foreground"
                                : "border border-border/70 bg-card text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {t}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <span className="text-[12px] font-medium text-muted-foreground">生成频率</span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          { label: "每天", value: "每天" },
                          { label: "工作日", value: "工作日" },
                          { label: "一/三/五", value: "每周一/三/五" },
                        ] as const
                      ).map((opt) => {
                        const active = schedulePref.freq === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setSchedulePref((p) => ({ ...p, freq: opt.value }))}
                            className={`rounded-full px-3 py-1 text-[12px] font-medium transition-colors ${
                              active
                                ? "bg-primary text-primary-foreground"
                                : "border border-border/70 bg-card text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Section 2: Compact 2-Column Unified Source Grid */}
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[14px] font-semibold text-foreground">订阅源</span>
                    <span className="font-mono text-[12px] tabular-nums text-muted-foreground">
                      已选 {selectedCount} / {allDailySources.length}
                    </span>
                    <div className="ms-1 inline-flex items-center rounded-full border border-border/60 bg-muted/50 p-0.5">
                      {(
                        [
                          { id: "all", label: "全部" },
                          { id: "design", label: "设计" },
                          { id: "ai", label: "AI" },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setSourceCategoryTab(tab.id)}
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                            sourceCategoryTab === tab.id
                              ? "bg-card text-foreground shadow-2xs"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <div className="relative">
                      <Search
                        className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                        strokeWidth={1.8}
                      />
                      <input
                        type="text"
                        value={sourceFilter}
                        onChange={(e) => setSourceFilter(e.target.value)}
                        placeholder="筛选来源…"
                        className="w-36 rounded-full border border-border/70 bg-muted/40 py-1 pl-7 pr-3 text-[12px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/15"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSelectVisibleSources(true)}
                      className="rounded-full px-2.5 py-1 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      全选
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectVisibleSources(false)}
                      className="rounded-full px-2.5 py-1 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      清空
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {filteredSources.map((src) => {
                    const checked = Boolean(draftEnabledMap[src.id]);
                    return (
                      <button
                        key={src.id}
                        type="button"
                        onClick={() =>
                          setDraftEnabledMap((prev) => ({ ...prev, [src.id]: !prev[src.id] }))
                        }
                        className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition-all ${
                          checked
                            ? "border-border/80 bg-card hover:border-foreground/25"
                            : "border-border/50 bg-muted/35 opacity-70 hover:opacity-100"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className={`size-1.5 shrink-0 rounded-full ${
                              src.category === "ai" ? "bg-[#F0B699]" : "bg-[#C7BEDB]"
                            }`}
                          />
                          <span className="truncate text-[13px] font-medium text-foreground">
                            {src.name}
                          </span>
                          {src.domain ? (
                            <span className="truncate text-[11px] text-muted-foreground">
                              {src.domain}
                            </span>
                          ) : null}
                        </span>
                        <span
                          className={`flex size-4 shrink-0 items-center justify-center rounded-sm transition-colors ${
                            checked
                              ? "bg-primary text-primary-foreground"
                              : "border border-border bg-card"
                          }`}
                        >
                          {checked ? <Check className="size-3" strokeWidth={2.5} /> : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer (Daily Mode) */}
        {mode === "daily" ? (
          <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-border/60 bg-muted/25 px-6 py-3.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-border/80 bg-card px-4 py-1.5 text-[13px] font-medium text-foreground transition-colors hover:bg-muted/50"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving || loading}
              onClick={() => void handleSaveDailyConfig()}
              className="inline-flex items-center gap-1.5 rounded-full bg-primary px-5 py-1.5 text-[13px] font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
            >
              {saving ? <Loader2 className="size-3.5 animate-spin" /> : null}
              <span>保存配置</span>
            </button>
          </footer>
        ) : null}
      </section>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
}
