import type {
  DailyReport,
  DailyReportKind,
  DailyReportListEntry,
  DailyReportSettings,
  DailyReportSourceInfo,
  DailyReportSourceStatus,
  ReportItem,
  ReportSource,
} from "@loom/contracts";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  cleanText,
  FALLBACK_REPORT_SOURCE,
  frontPage,
  groupByDate,
  isInternalLede,
  issueKey,
  itemKicker,
  itemSummary,
  itemTime,
  itemTitles,
  KIND_LABEL,
  KIND_LABEL_EN,
  KINDS,
  type ReportLang,
  relativeDay,
  reportHeadline,
  reportLede,
  reportTakeaway,
  shortDate,
  todayIsoInShanghai,
  versionTime,
} from "./report-helpers";
import type { LoomInspirationBridge } from "./types";

interface DailyReportViewProps {
  bridge: LoomInspirationBridge;
  theme?: "light" | "dark" | undefined;
  topBarLeft: React.ReactNode;
}

type PendingDelete = {
  kind: DailyReportKind;
  date: string;
  version?: string | undefined;
  label: string;
};

const LIST_FOLD = 8;
const LANG_KEY = "loom.inspiration.reportLang";
const FOLD_KEY = "loom.inspiration.datesFolded";

function readLang(): ReportLang {
  try {
    return window.localStorage.getItem(LANG_KEY) === "en" ? "en" : "zh";
  } catch {
    return "zh";
  }
}

function readFolded(): boolean {
  try {
    return window.localStorage.getItem(FOLD_KEY) === "1";
  } catch {
    return false;
  }
}

const Favicon: React.FC<{
  sourceId: string;
  sources?: Readonly<Record<string, ReportSource>> | undefined;
  size?: number;
}> = ({ sourceId, sources, size = 16 }) => {
  const s = sources?.[sourceId] ?? { ...FALLBACK_REPORT_SOURCE, name: sourceId };
  return (
    <span
      className="nd-fav"
      style={{ width: size, height: size, background: s.bg, color: s.fg, fontSize: Math.round(size * 0.56) }}
      aria-hidden="true"
    >
      {s.mark || sourceId.slice(0, 1).toUpperCase()}
    </span>
  );
};

const Pic: React.FC<{ src?: string | undefined; ratio: string; className?: string | undefined }> = ({
  src,
  ratio,
  className = "",
}) => {
  const [bad, setBad] = useState(false);
  if (!src || bad) return null;
  return (
    <span className={`nd-thumb ${className}`} style={{ aspectRatio: ratio }}>
      <img src={src} alt="" loading="lazy" decoding="async" onError={() => setBad(true)} />
    </span>
  );
};

export const DailyReportView: React.FC<DailyReportViewProps> = ({ bridge, theme = "light", topBarLeft }) => {
  const [subPage, setSubPage] = useState<"report" | "sources">("report");
  const [kind, setKind] = useState<DailyReportKind>("design");
  const [activeDate, setActiveDate] = useState<string | undefined>(undefined);
  const [activeVersion, setActiveVersion] = useState<string | undefined>(undefined);
  const [report, setReport] = useState<DailyReport | null>(null);
  const [latestDate, setLatestDate] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState<"loading" | "ready" | "empty" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [issues, setIssues] = useState<Record<DailyReportKind, readonly DailyReportListEntry[]>>({
    design: [],
    ai: [],
  });
  const [settings, setSettings] = useState<DailyReportSettings>({
    enabled: true,
    byKind: { design: { enabled: true }, ai: { enabled: true } },
  });
  const [sourcesKind, setSourcesKind] = useState<DailyReportKind>("design");
  const [sourcesList, setSourcesList] = useState<readonly DailyReportSourceInfo[]>([]);
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [sourcesSaving, setSourcesSaving] = useState(false);

  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [rowJobs, setRowJobs] = useState<Record<string, true>>({});
  const [genError, setGenError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "error" } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [lang, setLang] = useState<ReportLang>(readLang);
  const [folded, setFolded] = useState<boolean>(readFolded);
  const [listOpen, setListOpen] = useState(false);
  const [activeToc, setActiveToc] = useState("r-top");

  const mainRef = useRef<HTMLDivElement>(null);
  const pollTimersRef = useRef<Map<string, number>>(new Map());

  const showToast = useCallback((text: string, tone: "ok" | "error" = "ok") => {
    setToast({ text, tone });
    window.setTimeout(() => setToast(null), 3200);
  }, []);

  const isKindEnabled = useCallback(
    (k: DailyReportKind) => settings.byKind?.[k]?.enabled ?? settings.enabled,
    [settings],
  );

  const loadIssues = useCallback(async () => {
    const [d, a] = await Promise.all([
      bridge.listDailyReports({ kind: "design", limit: 30 }),
      bridge.listDailyReports({ kind: "ai", limit: 30 }),
    ]);
    setIssues({ design: d.items, ai: a.items });
  }, [bridge]);

  const loadSettings = useCallback(async () => {
    try {
      const s = await bridge.getDailyReportSettings();
      setSettings(s);
    } catch {
      // keep defaults
    }
  }, [bridge]);

  const loadReport = useCallback(
    async (targetKind: DailyReportKind, date?: string, version?: string) => {
      setKind(targetKind);
      setActiveDate(date);
      setActiveVersion(version);
      setStatus("loading");
      setError(null);
      setListOpen(false);
      try {
        const res = await bridge.getDailyReport({
          kind: targetKind,
          ...(date ? { date } : {}),
          ...(version ? { version } : {}),
        });
        setLatestDate(res.latest);
        if (res.report) {
          setReport(res.report);
          setStatus("ready");
          bridge.onReportViewed?.({
            date: res.report.date,
            version: res.report.version,
            kind: res.report.kind ?? targetKind,
          });
        } else {
          setReport(null);
          setStatus("empty");
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "日报载入失败");
        setStatus("error");
      }
    },
    [bridge],
  );

  const loadSourcesForKind = useCallback(
    async (k: DailyReportKind) => {
      setSourcesKind(k);
      setSourcesLoading(true);
      try {
        const res = await bridge.getDailyReportSources(k);
        setSourcesList(res.sources);
      } finally {
        setSourcesLoading(false);
      }
    },
    [bridge],
  );

  useEffect(() => {
    void loadSettings();
    void loadIssues();
    void loadReport("design");
    return () => {
      for (const id of pollTimersRef.current.values()) window.clearTimeout(id);
      pollTimersRef.current.clear();
    };
  }, [loadIssues, loadReport, loadSettings]);

  const pollJob = useCallback(
    (jobId: string, targetKind: DailyReportKind, targetDate: string) => {
      const k = issueKey(targetKind, targetDate);
      const step = async () => {
        try {
          const st = await bridge.getDailyReportJobStatus(jobId);
          if (!st) {
            setRowJobs((prev) => {
              const next = { ...prev };
              delete next[k];
              return next;
            });
            return;
          }
          if (st.status === "running") {
            const t = window.setTimeout(() => void step(), 1500);
            pollTimersRef.current.set(k, t);
            return;
          }
          pollTimersRef.current.delete(k);
          setRowJobs((prev) => {
            const next = { ...prev };
            delete next[k];
            return next;
          });
          if (st.status === "succeeded") {
            setGenError(null);
            await loadIssues();
            await loadReport(targetKind, targetDate, st.version);
            setExpanded((prev) => ({ ...prev, [k]: true }));
            showToast(`${KIND_LABEL[targetKind]}已生成`);
          } else {
            const msg = st.error || "生成失败";
            setGenError(msg);
            showToast(`生成失败：${msg}`, "error");
          }
        } catch (err) {
          pollTimersRef.current.delete(k);
          setRowJobs((prev) => {
            const next = { ...prev };
            delete next[k];
            return next;
          });
          setGenError(err instanceof Error ? err.message : "查询生成状态失败");
        }
      };
      const t = window.setTimeout(() => void step(), 900);
      pollTimersRef.current.set(k, t);
    },
    [bridge, loadIssues, loadReport, showToast],
  );

  const handleGenerate = useCallback(
    async (targetKind: DailyReportKind, date?: string, force = true) => {
      const targetDate = date || todayIsoInShanghai();
      const k = issueKey(targetKind, targetDate);
      setGenError(null);
      setRowJobs((prev) => ({ ...prev, [k]: true }));
      try {
        const job = await bridge.generateDailyReport({
          kind: targetKind,
          ...(date ? { date } : {}),
          force,
        });
        if (job.status === "running") {
          pollJob(job.jobId, targetKind, job.date);
        } else {
          setRowJobs((prev) => {
            const next = { ...prev };
            delete next[k];
            return next;
          });
          if (job.status === "succeeded") {
            await loadIssues();
            await loadReport(targetKind, job.date, job.version);
            showToast(`${KIND_LABEL[targetKind]}已生成`);
          } else {
            const msg = job.error || "生成失败";
            setGenError(msg);
            showToast(`生成失败：${msg}`, "error");
          }
        }
      } catch (err) {
        setRowJobs((prev) => {
          const next = { ...prev };
          delete next[k];
          return next;
        });
        const msg = err instanceof Error ? err.message : "无法启动日报生成";
        setGenError(msg);
        showToast(msg, "error");
      }
    },
    [bridge, loadIssues, loadReport, pollJob, showToast],
  );

  const handleDeleteConfirm = async () => {
    if (!pendingDelete) return;
    const target = pendingDelete;
    setPendingDelete(null);
    try {
      await bridge.deleteDailyReport({
        kind: target.kind,
        date: target.date,
        ...(target.version ? { version: target.version } : {}),
      });
      await loadIssues();
      if (kind === target.kind && (!activeDate || activeDate === target.date)) {
        await loadReport(target.kind);
      }
      showToast("已删除该期日报");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "删除失败", "error");
    }
  };

  const handleToggleMasterKind = async (k: DailyReportKind, enabled: boolean) => {
    setSourcesSaving(true);
    try {
      await bridge.updateDailyReportSettings({ kind: k, enabled });
      await loadSettings();
      showToast(enabled ? `已启用${KIND_LABEL[k]}` : `已关闭${KIND_LABEL[k]}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "保存失败", "error");
    } finally {
      setSourcesSaving(false);
    }
  };

  const handleToggleSource = async (id: string, enabled: boolean) => {
    setSourcesSaving(true);
    try {
      const res = await bridge.setDailyReportSources({
        kind: sourcesKind,
        sources: { [id]: enabled },
      });
      setSourcesList(res.sources);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "保存失败", "error");
    } finally {
      setSourcesSaving(false);
    }
  };

  const openItemUrl = (item: ReportItem) => {
    if (item.href) void bridge.openExternalUrl(item.href);
  };

  const sendStoryToChat = (e: React.MouseEvent, item: ReportItem) => {
    e.stopPropagation();
    const titles = itemTitles(item, lang);
    const summary = itemSummary(item, lang);
    const srcName = report?.sources?.[item.source]?.name ?? item.source;
    void bridge.createSimilarInChat({
      title: titles.title,
      prompt: [titles.title, summary, item.href ? `原文：${item.href}` : ""].filter(Boolean).join("\n"),
      sourceName: srcName,
      imageUrl: item.thumbnail,
      mode: "discuss",
    });
  };

  const changeLang = (next: ReportLang) => {
    setLang(next);
    try {
      window.localStorage.setItem(LANG_KEY, next);
    } catch {
      // ignore
    }
  };

  const toggleFolded = () => {
    setFolded((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(FOLD_KEY, next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  };

  const today = todayIsoInShanghai();
  const enabledKindList = KINDS.filter(isKindEnabled);
  const groups = useMemo(() => {
    const base = groupByDate(issues);
    const missingToday = enabledKindList.filter((k) => !issues[k].some((e) => e.date === today));
    if (
      (missingToday.length > 0 || enabledKindList.some((k) => issues[k].some((e) => e.date === today))) &&
      !base.some((g) => g.date === today)
    ) {
      base.unshift({ date: today, entries: {} });
    }
    return base;
  }, [enabledKindList, issues, today]);

  const { lead, grid, list, worth } = useMemo(
    () => (report ? frontPage(report) : { lead: undefined, grid: [], list: [], worth: [] }),
    [report],
  );
  const en = lang === "en";
  const toc = useMemo(
    () => [
      ...(lead ? [{ id: "r-top", label: en ? "Lead" : "头条" }] : []),
      ...(grid.length ? [{ id: "r-grid", label: en ? "Highlights" : "要闻" }] : []),
      ...(list.length ? [{ id: "r-list", label: en ? "More Stories" : "更多资讯" }] : []),
      ...(worth.length ? [{ id: "r-worth", label: en ? "Worth a Look" : "值得一看" }] : []),
      ...(report?.next.length ? [{ id: "r-next", label: en ? "Next Steps" : "待办" }] : []),
    ],
    [en, grid.length, lead, list.length, report?.next.length, worth.length],
  );

  useEffect(() => {
    const root = mainRef.current;
    if (!root || !toc.length) return undefined;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setActiveToc(e.target.id);
        }
      },
      { root, rootMargin: "0px 0px -70% 0px" },
    );
    for (const t of toc) {
      const el = document.getElementById(t.id);
      if (el) io.observe(el);
    }
    return () => io.disconnect();
  }, [report?.id, toc]);

  const currentJobBusy = Boolean(rowJobs[issueKey(kind, activeDate || report?.date || today)]);
  const kindMasterOn = isKindEnabled(kind);
  const shownList = listOpen || list.length - LIST_FOLD <= 1 ? list : list.slice(0, LIST_FOLD);

  const srcNameOf = (id: string) => report?.sources?.[id]?.name ?? id;

  return (
    <div className="insp-shell">
      <header className="insp-topbar">
        <div className="insp-topbar__left">
          {topBarLeft}
          {subPage === "sources" ? (
            <button type="button" className="insp-top-btn" onClick={() => setSubPage("report")}>
              <ArrowLeft size={13} />
              <span>返回日报</span>
            </button>
          ) : null}
        </div>
        <div className="insp-topbar__drag" />
        <div className="insp-topbar__right">
          <div className="nd-lang" role="group" aria-label="语言切换">
            <button type="button" data-active={lang === "zh" ? "1" : undefined} onClick={() => changeLang("zh")}>
              中
            </button>
            <button type="button" data-active={lang === "en" ? "1" : undefined} onClick={() => changeLang("en")}>
              EN
            </button>
          </div>
          <button
            type="button"
            className="insp-top-btn"
            disabled={currentJobBusy || !kindMasterOn}
            title={currentJobBusy ? "正在生成…" : "重新抓取并生成"}
            onClick={() => void handleGenerate(report?.kind ?? kind, report?.date ?? activeDate, true)}
          >
            <RefreshCw size={13} className={currentJobBusy ? "insp-spin" : ""} />
            <span>{currentJobBusy ? "生成中" : "刷新日报"}</span>
          </button>
          <button
            type="button"
            className="insp-top-icon"
            data-active={subPage === "sources" ? "1" : undefined}
            title="调整内容与来源"
            aria-label="调整内容与来源"
            onClick={() => {
              const next = subPage === "sources" ? "report" : "sources";
              setSubPage(next);
              if (next === "sources") void loadSourcesForKind(kind);
            }}
          >
            <SlidersHorizontal size={14} />
          </button>
        </div>
      </header>

      <div className="insp-card-body">
        <aside className="insp-sidebar">
          <div className="nd-side__scroll">
            <div className="nd-side__heading-row">
              <span>历史期刊</span>
              {groups.length > 0 ? (
                <button
                  type="button"
                  className="nd-side__fold"
                  aria-expanded={!folded}
                  title={folded ? "展开全部日期" : "折叠日期列表"}
                  onClick={toggleFolded}
                >
                  <ChevronDown size={13} style={{ transform: folded ? "rotate(-90deg)" : undefined }} />
                </button>
              ) : null}
            </div>

            {groups
              .filter((g) => (folded ? g.date === (activeDate || report?.date || today) || g === groups[0] : true))
              .map((g) => {
                const d = shortDate(g.date);
                const rel = relativeDay(g.date);
                return (
                  <section key={g.date} className="nd-side__day">
                    <div className="nd-side__dayhead nd-tnum">
                      <span>
                        {d.md} {d.wd}
                      </span>
                      {rel ? <em>{rel}</em> : null}
                    </div>
                    <ul>
                      {KINDS.map((k) => {
                        if (!isKindEnabled(k)) return null;
                        const entry = g.entries[k];
                        const key = issueKey(k, g.date);
                        const busy = Boolean(rowJobs[key]);
                        if (!entry) {
                          if (g.date !== today) return null;
                          return (
                            <li key={k} className="nd-side__item">
                              <button
                                type="button"
                                className="nd-side__row nd-side__genrow"
                                data-kind={k}
                                disabled={busy}
                                onClick={() => void handleGenerate(k, g.date)}
                              >
                                <span className="nd-side__dot" aria-hidden="true" />
                                <span className="nd-side__rt">
                                  <span className="nd-side__rk">
                                    {busy ? `正在生成${KIND_LABEL[k]}…` : `生成 ${KIND_LABEL[k]}`}
                                    {!busy ? <Plus size={12} /> : null}
                                  </span>
                                </span>
                              </button>
                            </li>
                          );
                        }
                        const newest = issues[k][0]?.date === g.date;
                        const isRowActive =
                          subPage === "report" && kind === k && (activeDate ? activeDate === g.date : newest);
                        const versions = entry.versions ?? [];
                        const hasTree = versions.length > 1;
                        const treeOpen = hasTree && Boolean(expanded[key]);
                        const rowLabel = `${d.md} ${KIND_LABEL[k]}`;
                        return (
                          <li key={k} className="nd-side__item" data-open={treeOpen ? "1" : undefined}>
                            <div className="nd-side__rowwrap">
                              <button
                                type="button"
                                className="nd-side__row"
                                data-kind={k}
                                data-active={isRowActive && (!hasTree || !treeOpen) ? "1" : undefined}
                                onClick={() => {
                                  setSubPage("report");
                                  void loadReport(k, newest ? undefined : g.date);
                                }}
                              >
                                <span className="nd-side__dot" aria-hidden="true" />
                                <span className="nd-side__rt">
                                  <span className="nd-side__rk">
                                    {KIND_LABEL[k]} <em className="nd-tnum">第 {entry.issue} 期</em>
                                    {hasTree ? <em className="nd-side__vc">{versions.length} 版</em> : null}
                                  </span>
                                  <span className="nd-side__rh">{reportHeadline(entry, lang)}</span>
                                </span>
                              </button>
                              {hasTree ? (
                                <button
                                  type="button"
                                  className="nd-side__twist"
                                  aria-label={treeOpen ? "收起版本" : "展开版本"}
                                  onClick={() => setExpanded((prev) => ({ ...prev, [key]: !prev[key] }))}
                                >
                                  <ChevronRight
                                    size={12}
                                    style={{ transform: treeOpen ? "rotate(90deg)" : undefined }}
                                  />
                                </button>
                              ) : null}
                              <span className="nd-side__acts">
                                <button
                                  type="button"
                                  className="nd-side__act"
                                  title="重新生成"
                                  disabled={busy}
                                  onClick={() => void handleGenerate(k, g.date, true)}
                                >
                                  <RefreshCw size={12} className={busy ? "insp-spin" : ""} />
                                </button>
                                <button
                                  type="button"
                                  className="nd-side__act nd-side__act--danger"
                                  title="删除"
                                  disabled={busy}
                                  onClick={() => setPendingDelete({ kind: k, date: g.date, label: rowLabel })}
                                >
                                  <Trash2 size={12} />
                                </button>
                              </span>
                            </div>
                            {treeOpen ? (
                              <ul className="nd-side__versions">
                                {versions.map((v, vi) => {
                                  const vActive = isRowActive && (activeVersion ? activeVersion === v.id : vi === 0);
                                  return (
                                    <li key={v.id} className="nd-side__vitem">
                                      <button
                                        type="button"
                                        className="nd-side__vrow"
                                        data-active={vActive ? "1" : undefined}
                                        onClick={() => {
                                          setSubPage("report");
                                          void loadReport(k, g.date, vi === 0 ? undefined : v.id);
                                        }}
                                      >
                                        <span className="nd-side__vt nd-tnum">
                                          {versionTime(v.generatedAt)}
                                          {vi === 0 ? <em>最新</em> : null}
                                        </span>
                                        <span className="nd-side__vh">{reportHeadline(v, lang)}</span>
                                      </button>
                                      <span className="nd-side__acts">
                                        <button
                                          type="button"
                                          className="nd-side__act nd-side__act--danger"
                                          title="删除此版本"
                                          onClick={() =>
                                            setPendingDelete({
                                              kind: k,
                                              date: g.date,
                                              version: v.id,
                                              label: `${rowLabel} · ${versionTime(v.generatedAt)}`,
                                            })
                                          }
                                        >
                                          <Trash2 size={11} />
                                        </button>
                                      </span>
                                    </li>
                                  );
                                })}
                              </ul>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })}
          </div>

          <div className="nd-side__foot">
            <div className="nd-side__schedule-note">
              <Clock size={14} />
              <span>{enabledKindList.length > 0 ? "支持随时手动采集最新资讯" : "日报类型已关闭"}</span>
            </div>
            <button
              type="button"
              className="nd-side__set"
              data-active={subPage === "sources" ? "1" : undefined}
              onClick={() => {
                const next = subPage === "sources" ? "report" : "sources";
                setSubPage(next);
                if (next === "sources") void loadSourcesForKind(kind);
              }}
            >
              <SlidersHorizontal size={14} />
              <span>调整内容与来源</span>
            </button>
          </div>
        </aside>

        <main className="insp-main" ref={mainRef}>
          {subPage === "sources" ? (
            <div className="pg-root pg-root--sources">
              <div className="src-page">
                <div className="pg-srchead__row">
                  <h1>日报内容与来源</h1>
                  <button type="button" className="pg-back" onClick={() => setSubPage("report")}>
                    <ArrowLeft size={14} /> 返回日报
                  </button>
                </div>
                <p className="pg-srchead__meta">按分类开启或屏蔽特定行业媒体源，关闭的来源会在下次生成时自动跳过。</p>

                <div className="nd-srctabs" role="tablist">
                  {KINDS.map((k) => (
                    <button
                      key={k}
                      type="button"
                      role="tab"
                      aria-selected={sourcesKind === k}
                      data-active={sourcesKind === k ? "1" : undefined}
                      onClick={() => void loadSourcesForKind(k)}
                    >
                      {KIND_LABEL[k]}
                    </button>
                  ))}
                </div>

                <div className="src-page__section">
                  <div className="pg-srcrow">
                    <div className="pg-srcrow__info">
                      <div className="pg-srcrow__name">
                        <strong>启用 {KIND_LABEL[sourcesKind]}</strong>
                      </div>
                      <div className="pg-srcrow__hint">
                        {isKindEnabled(sourcesKind)
                          ? "已开启：支持一键生成与历史归档"
                          : "已关闭：停止生成新期数，已生成的历史期仍可阅读"}
                      </div>
                    </div>
                    <label className="insp-switch">
                      <input
                        type="checkbox"
                        checked={isKindEnabled(sourcesKind)}
                        disabled={sourcesSaving}
                        onChange={(e) => void handleToggleMasterKind(sourcesKind, e.currentTarget.checked)}
                      />
                      <span className="insp-switch__track" />
                    </label>
                  </div>
                </div>

                <div className="src-page__section">
                  <div className="src-page__sec-head">
                    <h2>信息源列表</h2>
                    <span className="nd-meta nd-tnum">
                      {sourcesList.filter((s) => s.enabled).length} / {sourcesList.length} 已启用
                    </span>
                  </div>
                  {sourcesLoading ? (
                    <p className="src-page__note">正在载入来源…</p>
                  ) : (
                    <div className="pg-srclist">
                      {sourcesList.map((s) => (
                        <div className="pg-srcrow" key={s.id}>
                          <div className="pg-srcrow__info">
                            <div className="pg-srcrow__name">
                              <span
                                className="nd-fav"
                                style={{ width: 18, height: 18, background: s.bg, color: s.fg, fontSize: 10 }}
                              >
                                {s.mark}
                              </span>
                              <strong>{s.name}</strong>
                              {s.domain ? <span>{s.domain}</span> : null}
                              {!s.defaultEnabled ? <span className="nd-badge">默认关闭</span> : null}
                              {!s.fetchable ? <span className="nd-badge">暂不可抓取</span> : null}
                            </div>
                            {s.skipReason && !s.fetchable ? (
                              <div className="pg-srcrow__hint">{s.skipReason}</div>
                            ) : null}
                          </div>
                          <label className="insp-switch">
                            <input
                              type="checkbox"
                              checked={s.enabled}
                              disabled={sourcesSaving}
                              onChange={(e) => void handleToggleSource(s.id, e.currentTarget.checked)}
                            />
                            <span className="insp-switch__track" />
                          </label>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : status === "loading" ? (
            <div className="nd-article">
              <div className="nd-col">
                <div className="nd-empty">
                  <p className="nd-empty__t">正在载入日报…</p>
                </div>
              </div>
            </div>
          ) : status === "error" ? (
            <div className="nd-article">
              <div className="nd-col">
                <div className="nd-empty">
                  <p className="nd-empty__t">日报暂时无法载入</p>
                  <p className="nd-meta">{error}</p>
                  <div className="nd-empty__acts">
                    <button
                      type="button"
                      className="pg-btn pg-btn--primary"
                      onClick={() => void loadReport(kind, activeDate, activeVersion)}
                    >
                      重试
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : !report || status === "empty" ? (
            <div className="nd-article">
              <div className="nd-col">
                <header className="nd-mast">
                  <div className="nd-mast__row nd-tnum">
                    <span className="nd-mast__brand">
                      Loom<span>{KIND_LABEL[kind]}</span>
                    </span>
                  </div>
                </header>
                <section className="nd-empty">
                  <p className="nd-empty__t">
                    {activeDate ? `${shortDate(activeDate).md}没有日报` : "还没有生成今日日报"}
                  </p>
                  <p className="nd-meta">
                    {kindMasterOn
                      ? "点击下方按钮，立即抓取设计 & AI 前沿资讯并整合成今日期刊。"
                      : `${KIND_LABEL[kind]}当前处于关闭状态。`}
                  </p>
                  <div className="nd-empty__acts">
                    <button
                      type="button"
                      className="pg-btn pg-btn--primary"
                      disabled={currentJobBusy || !kindMasterOn}
                      onClick={() => void handleGenerate(kind, activeDate, true)}
                    >
                      {currentJobBusy ? "正在抓取并整理…" : "立即生成一期"}
                    </button>
                    {latestDate && latestDate !== activeDate ? (
                      <button
                        type="button"
                        className="pg-btn pg-btn--ghost"
                        onClick={() => void loadReport(kind, latestDate)}
                      >
                        查看最近一期 · {shortDate(latestDate).md}
                      </button>
                    ) : null}
                    {!kindMasterOn ? (
                      <button
                        type="button"
                        className="pg-btn pg-btn--ghost"
                        onClick={() => {
                          setSubPage("sources");
                          void loadSourcesForKind(kind);
                        }}
                      >
                        去开启
                      </button>
                    ) : null}
                  </div>
                  {genError ? <p className="pg-inline-err">{genError}</p> : null}
                </section>
              </div>
            </div>
          ) : (
            <div className="nd-article nd-article--front">
              <article className="nd-col">
                <header className="nd-mast">
                  <div className="nd-mast__row nd-tnum">
                    <span className="nd-mast__brand">
                      Loom
                      <span>{report.kind ? (en ? KIND_LABEL_EN[report.kind] : KIND_LABEL[report.kind]) : "日报"}</span>
                    </span>
                    <span className="nd-mast__issue">No. {report.issue}</span>
                  </div>
                  <div className="nd-mast__meta nd-tnum">
                    <span>{en ? report.date : `${report.dateLabel} · ${report.weekday}`}</span>
                    <span>
                      {en
                        ? `Updated ${report.generatedAt} · ~${report.readMinutes} min`
                        : `${report.generatedAt} 更新 · 约 ${report.readMinutes} 分钟`}
                    </span>
                  </div>
                </header>

                {(() => {
                  const activeHeadline = reportHeadline(report, lang);
                  const activeLede = reportLede(report, lang);
                  const dek = !isInternalLede(activeLede) ? activeLede : undefined;
                  if (!dek && !report.takeaways?.length && !activeHeadline) return null;
                  return (
                    <section className="nd-briefbox" aria-label={en ? "Summary" : "今日导读"}>
                      <div className="nd-briefbox__row">
                        <span className="nd-briefbox__label">{en ? "SUMMARY" : "导读"}</span>
                        <span className="nd-briefbox__stat nd-tnum">
                          {en
                            ? `${report.sourcesScanned} sources scanned`
                            : `覆盖 ${report.sourcesScanned} 个权威资讯源`}
                        </span>
                      </div>
                      {activeHeadline ? <h2 className="nd-briefbox__head">{activeHeadline}</h2> : null}
                      {dek ? <p className="nd-briefbox__dek">{dek}</p> : null}
                      {report.takeaways?.length ? (
                        <ul className="nd-briefbox__list">
                          {report.takeaways.map((t, idx) => {
                            const tk = reportTakeaway(t, lang);
                            return (
                              <li key={idx} className="nd-briefbox__item">
                                {tk.lead ? <b>{tk.lead}</b> : null}
                                {tk.text}
                              </li>
                            );
                          })}
                        </ul>
                      ) : null}
                    </section>
                  );
                })()}

                {lead ? (
                  <div className="nd-hero" id="r-top" onClick={() => openItemUrl(lead)}>
                    <Pic src={lead.thumbnail} ratio="16 / 9" className="nd-hero__pic" />
                    <div className="nd-hero__text">
                      {lead.kicker ? <span className="nd-ek">{itemKicker(lead.kicker, lang)}</span> : null}
                      <h3 className="nd-hero__title">{itemTitles(lead, lang).title}</h3>
                      {itemTitles(lead, lang).original ? (
                        <p className="nd-hero__orig">{itemTitles(lead, lang).original}</p>
                      ) : null}
                      {itemSummary(lead, lang) ? <p className="nd-hero__dek">{itemSummary(lead, lang)}</p> : null}
                      <div className="nd-item-foot">
                        <span className="nd-byline">
                          <Favicon sourceId={lead.source} sources={report.sources} size={14} />
                          <span>{srcNameOf(lead.source)}</span>
                          {itemTime(lead.time, lang) ? (
                            <>
                              <span className="nd-sep" />
                              <span className="nd-tnum">{itemTime(lead.time, lang)}</span>
                            </>
                          ) : null}
                        </span>
                        <div className="nd-item-acts">
                          <button type="button" className="nd-mini-act" onClick={(e) => sendStoryToChat(e, lead)}>
                            <MessageSquarePlus size={12} /> 聊这条
                          </button>
                          {lead.href ? (
                            <span className="nd-mini-link">
                              原文 <ExternalLink size={11} />
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <section className="nd-empty">
                    <p className="nd-empty__t">{en ? "No stories in this issue" : "本期暂无内容"}</p>
                  </section>
                )}

                {grid.length > 0 ? (
                  <section className="nd-grid" id="r-grid" aria-label={en ? "Highlights" : "要闻"}>
                    {grid.map((g) => {
                      const titles = itemTitles(g, lang);
                      const sum = itemSummary(g, lang);
                      return (
                        <div key={g.id} className="nd-card" onClick={() => openItemUrl(g)}>
                          <Pic src={g.thumbnail} ratio="3 / 2" />
                          {g.kicker ? <span className="nd-ek">{itemKicker(g.kicker, lang)}</span> : null}
                          <h4 className="nd-card__title">{titles.title}</h4>
                          {sum ? <p className="nd-card__dek">{sum}</p> : null}
                          <div className="nd-item-foot">
                            <span className="nd-emeta nd-tnum">
                              <span>{srcNameOf(g.source)}</span>
                              {itemTime(g.time, lang) ? (
                                <>
                                  <span className="nd-sep" />
                                  <span>{itemTime(g.time, lang)}</span>
                                </>
                              ) : null}
                            </span>
                            <button type="button" className="nd-mini-act" onClick={(e) => sendStoryToChat(e, g)}>
                              <MessageSquarePlus size={12} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </section>
                ) : null}

                {list.length > 0 ? (
                  <section className="nd-flow" id="r-list" aria-label={en ? "More Stories" : "更多资讯"}>
                    <h2 className="nd-flow__h">{en ? "More Stories" : "更多资讯"}</h2>
                    <ul className="nd-rows">
                      {shownList.map((i) => {
                        const t = itemTitles(i, lang);
                        return (
                          <li key={i.id} onClick={() => openItemUrl(i)}>
                            <div className="nd-rows__text">
                              <span className="nd-rows__title">{t.title}</span>
                              {t.original ? <span className="nd-orig">{t.original}</span> : null}
                              {itemSummary(i, lang) ? <p className="nd-rows__dek">{itemSummary(i, lang)}</p> : null}
                              <div className="nd-item-foot">
                                <span className="nd-emeta nd-tnum">
                                  <span>{srcNameOf(i.source)}</span>
                                  {itemTime(i.time, lang) ? (
                                    <>
                                      <span className="nd-sep" />
                                      <span>{itemTime(i.time, lang)}</span>
                                    </>
                                  ) : null}
                                </span>
                                <button type="button" className="nd-mini-act" onClick={(e) => sendStoryToChat(e, i)}>
                                  <MessageSquarePlus size={12} /> 聊这条
                                </button>
                              </div>
                            </div>
                            <Pic src={i.thumbnail} ratio="1 / 1" className="nd-rows__pic" />
                          </li>
                        );
                      })}
                    </ul>
                    {list.length - LIST_FOLD > 1 ? (
                      <button type="button" className="nd-more nd-tnum" onClick={() => setListOpen((o) => !o)}>
                        {listOpen
                          ? en
                            ? "Collapse"
                            : "收起"
                          : en
                            ? `Show ${list.length - LIST_FOLD} more`
                            : `展开其余 ${list.length - LIST_FOLD} 条`}
                        <ChevronDown size={12} style={{ transform: listOpen ? "rotate(180deg)" : undefined }} />
                      </button>
                    ) : null}
                  </section>
                ) : null}

                {worth.length > 0 ? (
                  <section className="nd-flow" id="r-worth" aria-label={en ? "Worth a Look" : "值得一看"}>
                    <h2 className="nd-flow__h">{en ? "Worth a Look" : "值得一看"}</h2>
                    <div className="nd-worthrow">
                      {worth.map((w) => (
                        <div key={w.id} className="nd-card nd-card--sm" onClick={() => openItemUrl(w)}>
                          <Pic src={w.thumbnail} ratio="16 / 10" />
                          <h4 className="nd-card__title">{itemTitles(w, lang).title}</h4>
                          <span className="nd-emeta nd-tnum">{srcNameOf(w.source)}</span>
                        </div>
                      ))}
                    </div>
                  </section>
                ) : null}

                {report.next.length > 0 ? (
                  <section className="nd-flow" id="r-next" aria-label={en ? "Next Steps" : "待办"}>
                    <h2 className="nd-flow__h">{en ? "Next Steps" : "待办"}</h2>
                    <ul className="nd-todo">
                      {report.next.map((t) => (
                        <li key={t.id} data-done={t.done ? "1" : undefined}>
                          <span className="nd-todo__box">{t.done ? <Check size={11} /> : null}</span>
                          <span className="nd-todo__text">{cleanText(t.text)}</span>
                          <span className="nd-todo__who">{t.owner === "you" ? (en ? "You" : "需要你") : "Loom"}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}

                {report.meta?.sourceStatus?.length ? (
                  <footer className="nd-foot">
                    <div className="nd-srcnote nd-tnum">
                      <div className="nd-srcnote__head">
                        <span>{en ? "Sources" : "本期采集源"}</span>
                        <span>
                          {report.meta.sourceStatus.filter((s: DailyReportSourceStatus) => s.ok).length} 个可用
                        </span>
                      </div>
                      <p className="nd-srcnote__list">
                        {report.meta.sourceStatus
                          .filter((s: DailyReportSourceStatus) => !s.skipped && s.error !== "disabled")
                          .map((s: DailyReportSourceStatus, idx: number, arr: DailyReportSourceStatus[]) => (
                            <span key={s.id} data-ok={s.ok ? "true" : "false"}>
                              {s.name}
                              <em>{s.ok ? s.itemCount : "暂不可用"}</em>
                              {idx < arr.length - 1 ? " · " : ""}
                            </span>
                          ))}
                      </p>
                    </div>
                  </footer>
                ) : null}
              </article>

              {toc.length > 1 ? (
                <nav className="nd-toc" aria-label="本期目录">
                  <div className="nd-toc__label">{en ? "Contents" : "本期目录"}</div>
                  {toc.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      data-active={activeToc === t.id ? "1" : undefined}
                      onClick={() => document.getElementById(t.id)?.scrollIntoView({ behavior: "smooth" })}
                    >
                      {t.label}
                    </button>
                  ))}
                </nav>
              ) : null}
            </div>
          )}
        </main>
      </div>

      {pendingDelete && typeof document !== "undefined"
        ? createPortal(
            <div className="loom-insp-portal" data-loom-theme={theme}>
              <div
                className="pg-overlay"
                role="dialog"
                aria-modal="true"
                onMouseDown={(e) => {
                  if (e.target === e.currentTarget) setPendingDelete(null);
                }}
              >
                <div className="nd-confirm">
                  <h3>{pendingDelete.version ? "删除这个版本？" : `删除 ${pendingDelete.label}？`}</h3>
                  <p>
                    {pendingDelete.version
                      ? `将删除「${pendingDelete.label}」，对应的本地报告文件也会一并清除。`
                      : `将删除「${pendingDelete.label}」的全部版本与本地缓存缩略图，此操作不可撤销。`}
                  </p>
                  <div className="nd-confirm__acts">
                    <button type="button" className="pg-btn pg-btn--ghost" onClick={() => setPendingDelete(null)}>
                      取消
                    </button>
                    <button type="button" className="pg-btn pg-btn--danger" onClick={() => void handleDeleteConfirm()}>
                      删除
                    </button>
                  </div>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}

      {toast && typeof document !== "undefined"
        ? createPortal(
            <div className="loom-insp-portal" data-loom-theme={theme}>
              <div className="nd-toast" data-tone={toast.tone} role="status">
                {toast.text}
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
};
