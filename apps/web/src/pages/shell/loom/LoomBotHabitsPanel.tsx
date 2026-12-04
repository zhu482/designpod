import type {
  LoomBotHabitsOverview,
  LoomHabitAnchorAsset,
  LoomHabitCertifiedImage,
  LoomHabitRuleType,
  LoomHabitStyleRule,
  LoomHabitToolItem,
  LoomHabitVisualBoard,
} from "@loom/contracts/habits";
import { LOOM_HABIT_LIMITS, LOOM_HABIT_TYPES } from "@loom/contracts/habits";
import { Input, Textarea } from "@opendesignbot/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Image as ImageIcon,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  decideLoomBotHabitStyleRule,
  decideLoomBotHabitVisualBoard,
  deleteLoomBotHabitStyleRule,
  deleteLoomBotHabitVisualBoard,
  getLoomBotHabits,
  listLoomBotHabitCertifiedImages,
  synthesizeLoomBotHabits,
  updateLoomBotHabitToolbox,
  upsertLoomBotHabitStyleRule,
  upsertLoomBotHabitVisualBoard,
} from "../../../lib/loom/loom-habits-client";

const TYPE_LABELS: Record<LoomHabitRuleType, string> = {
  image: "图片",
  slides: "PPT",
  webpage: "网页",
  text: "文案",
};

const DEFAULT_SCENES: Record<LoomHabitRuleType, string> = {
  image: "图片通用",
  slides: "PPT 通用",
  webpage: "网页通用",
  text: "文案通用",
};

const RULE_PLACEHOLDERS: Record<LoomHabitRuleType, string> = {
  image: "例如：画面保留留白呼吸感，不要在图上堆砌大段文字",
  slides: "例如：标题直接写核心结论，每页不超过 3 个要点",
  webpage: "例如：首屏只突出一个主行动按钮，模块之间留白充足",
  text: "例如：先给结论再展开，少用空话套话，段落尽量短",
};

const RULE_STARTER_EXAMPLES: Record<LoomHabitRuleType, readonly string[]> = {
  image: [
    "画面保留留白与呼吸感",
    "图内不要堆砌大段文字",
    "避免高饱和荧光配色",
  ],
  slides: [
    "每页只讲一个核心结论",
    "要点不超过 3 条，多用图表对比",
    "配色克制，主色不超过两种",
  ],
  webpage: [
    "首屏聚焦核心信息，减少装饰元素",
    "卡片层级清晰，保持充足留白",
  ],
  text: [
    "直接给结论，少用客套废话",
    "分段简短，方便快速扫读",
  ],
};

const BASE_ASPECT_RATIOS = ["1:1", "3:4", "4:3", "16:9", "9:16"] as const;
const BASE_EXPORT_FORMATS = ["PNG", "PDF", "PPTX", "HTML"] as const;

function ThumbImage({
  src,
  alt,
  className,
}: {
  src: string;
  alt: string;
  className: string;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <div
      title={alt}
      className={`flex items-center justify-center overflow-hidden border border-border/50 bg-muted/60 text-muted-foreground ${className}`}
    >
      {!failed ? (
        <img
          src={src}
          alt={alt}
          className="size-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <ImageIcon className="size-4 opacity-50" />
      )}
    </div>
  );
}

function AnchorStrip({ anchors }: { anchors: readonly LoomHabitAnchorAsset[] }) {
  if (anchors.length === 0) return null;
  const cols =
    anchors.length === 1
      ? "grid-cols-1"
      : anchors.length === 2
        ? "grid-cols-2"
        : "grid-cols-3";
  return (
    <div className={`grid gap-2 ${cols}`}>
      {anchors.slice(0, 3).map((anchor) => (
        <ThumbImage
          key={anchor.assetId}
          src={anchor.contentUrl}
          alt={anchor.name}
          className={
            anchors.length === 1
              ? "aspect-[16/9] w-full rounded-xl"
              : "aspect-[4/3] w-full rounded-xl"
          }
        />
      ))}
    </div>
  );
}

function HabitModalShell({
  title,
  subtitle,
  maxWidthClass = "max-w-[480px]",
  busy,
  error,
  onClose,
  onSave,
  saveLabel = "保存并记住",
  footerLeft,
  testId,
  children,
}: {
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSave: () => void;
  saveLabel?: string;
  footerLeft?: ReactNode;
  testId?: string;
  children: ReactNode;
}) {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [busy, onClose]);

  const content = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-testid={testId}
      className="fixed inset-0 z-[75] flex items-center justify-center p-4 sm:p-6"
    >
      <button
        type="button"
        aria-label="关闭弹窗"
        tabIndex={-1}
        disabled={busy}
        onClick={onClose}
        className="fixed inset-0 bg-foreground/20 backdrop-blur-sm"
      />
      <section
        className={`relative z-10 flex max-h-[86vh] w-full ${maxWidthClass} flex-col overflow-hidden rounded-[22px] border border-border/60 bg-card shadow-[0_24px_64px_rgba(20,21,24,0.16)] dark:shadow-[0_24px_64px_rgba(0,0,0,0.45)]`}
      >
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-border/50 px-5 pt-4 pb-3.5">
          <div className="min-w-0 space-y-0.5">
            <h3 className="text-[16px] font-semibold tracking-tight text-foreground">{title}</h3>
            {subtitle ? (
              <p className="text-[12px] leading-relaxed text-muted-foreground">{subtitle}</p>
            ) : null}
          </div>
          <button
            type="button"
            disabled={busy}
            aria-label="关闭"
            onClick={onClose}
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-50"
          >
            <X className="size-4" />
          </button>
        </header>

        <div className="rk-scroll flex-1 space-y-4 overflow-y-auto px-5 py-4">{children}</div>

        <footer className="flex shrink-0 flex-col gap-2.5 border-t border-border/50 bg-muted/20 px-5 py-3.5">
          {error ? (
            <p role="alert" className="text-[12px] text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 text-[11px] text-muted-foreground">{footerLeft}</div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="inline-flex h-9 items-center rounded-full px-4 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={onSave}
                className="inline-flex h-9 items-center rounded-full bg-primary px-5 text-[13px] font-medium text-primary-foreground shadow-[0_2px_8px_rgba(20,21,24,0.14)] transition-opacity hover:opacity-90 disabled:opacity-50 dark:shadow-none"
              >
                {busy ? "保存中…" : saveLabel}
              </button>
            </div>
          </div>
        </footer>
      </section>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(content, document.body) : content;
}

/**
 * Creative Habits sub-view (`创作习惯`), designed for the right floating panel (~380-440px).
 * Structure:
 * 1. Clear top summary & one-tap summarize action (with real library image previews)
 * 2. Pending review queue (`待你确认`) with unmistakable Remember / Edit / Dismiss controls
 * 3. Visual style boards (`偏好的画风`)
 * 4. Creation rules (`创作规矩`) with clean 4-type tabs and 1-tap starter chips
 * 5. Compact defaults & frequent tools (`默认偏好`) using sleek pill selectors
 */
export function LoomBotHabitsPanel({ botId }: { botId: string }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [activeType, setActiveType] = useState<LoomHabitRuleType>("image");
  const [showMutedTools, setShowMutedTools] = useState(false);

  const [boardDraft, setBoardDraft] = useState<{
    id?: string;
    fromPending?: boolean;
    scene: string;
    summary: string;
    avoid: string;
    anchorAssetIds: string[];
  } | null>(null);
  const [certifiedImages, setCertifiedImages] = useState<LoomHabitCertifiedImage[]>([]);
  const [loadingImages, setLoadingImages] = useState(false);

  const [ruleDraft, setRuleDraft] = useState<{
    id?: string;
    fromPending?: boolean;
    type: LoomHabitRuleType;
    scene: string;
    text: string;
  } | null>(null);

  const habitsQuery = useQuery({
    queryKey: ["loom", "bot-habits", botId],
    queryFn: () => getLoomBotHabits(botId),
    staleTime: 10_000,
  });

  const overview = habitsQuery.data ?? null;

  const setCachedOverview = (next: LoomBotHabitsOverview) => {
    queryClient.setQueryData(["loom", "bot-habits", botId], next);
  };

  const runMutation = async (
    fn: () => Promise<LoomBotHabitsOverview>,
    okText?: string,
    opts?: { inModal?: boolean },
  ): Promise<boolean> => {
    setBusy(true);
    if (opts?.inModal) setModalError(null);
    else setNotice(null);
    try {
      const next = await fn();
      setCachedOverview(next);
      if (okText) setNotice({ tone: "info", text: okText });
      return true;
    } catch (error) {
      const msg = error instanceof Error ? error.message : "操作没有成功，请稍后再试";
      if (opts?.inModal) setModalError(msg);
      else setNotice({ tone: "error", text: msg });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleSynthesize = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await synthesizeLoomBotHabits(botId, {
        includeVisual: true,
        includeRules: true,
      });
      setCachedOverview(res.overview);
      if (res.createdBoards > 0 || res.createdRules > 0) {
        const parts: string[] = [];
        if (res.createdBoards > 0) parts.push(`${res.createdBoards} 组画风`);
        if (res.createdRules > 0) parts.push(`${res.createdRules} 条规矩`);
        setNotice({
          tone: "info",
          text: `新总结出 ${parts.join("、")}，在下方点「记住」即可生效`,
        });
      } else {
        setNotice({
          tone: "info",
          text: "没有发现新的待确认偏好，也可以直接在下面手动添加",
        });
      }
    } catch (error) {
      setNotice({
        tone: "error",
        text: error instanceof Error ? error.message : "总结失败，请稍后再试",
      });
    } finally {
      setBusy(false);
    }
  };

  const openBoardEditor = async (board?: LoomHabitVisualBoard) => {
    setNotice(null);
    setModalError(null);
    setRuleDraft(null);
    setBoardDraft({
      id: board?.id,
      fromPending: board?.status === "pending",
      scene: board?.scene ?? "",
      summary: board?.summary ?? "",
      avoid: board?.avoid ?? "",
      anchorAssetIds: board?.anchorAssets.map((a) => a.assetId) ?? [],
    });
    setLoadingImages(true);
    try {
      const imgs = await listLoomBotHabitCertifiedImages(botId);
      setCertifiedImages(imgs);
    } catch {
      setCertifiedImages([]);
    } finally {
      setLoadingImages(false);
    }
  };

  const toggleDraftAnchor = (assetId: string) => {
    setModalError(null);
    setBoardDraft((prev) => {
      if (!prev) return prev;
      const exists = prev.anchorAssetIds.includes(assetId);
      if (exists) {
        return { ...prev, anchorAssetIds: prev.anchorAssetIds.filter((id) => id !== assetId) };
      }
      if (prev.anchorAssetIds.length >= LOOM_HABIT_LIMITS.maxAnchorsPerBoard) {
        setModalError(`每组画风最多选 ${LOOM_HABIT_LIMITS.maxAnchorsPerBoard} 张参考图`);
        return prev;
      }
      return { ...prev, anchorAssetIds: [...prev.anchorAssetIds, assetId] };
    });
  };

  const saveBoardDraft = async () => {
    if (!boardDraft) return;
    if (!boardDraft.scene.trim() || !boardDraft.summary.trim()) {
      setModalError("先填一下适用场景和画面特点再保存");
      return;
    }
    const payload = {
      scene: boardDraft.scene.trim(),
      summary: boardDraft.summary.trim(),
      avoid: boardDraft.avoid.trim(),
      anchorAssetIds: boardDraft.anchorAssetIds,
    };
    const ok = await runMutation(
      () =>
        boardDraft.id && boardDraft.fromPending
          ? decideLoomBotHabitVisualBoard(botId, boardDraft.id, {
              action: "approve",
              ...payload,
            })
          : upsertLoomBotHabitVisualBoard(botId, { id: boardDraft.id, ...payload }),
      "画风已记住",
      { inModal: true },
    );
    if (ok) {
      setBoardDraft(null);
      setModalError(null);
    }
  };

  const openRuleEditor = (rule?: LoomHabitStyleRule, presetText?: string) => {
    setNotice(null);
    setModalError(null);
    setBoardDraft(null);
    const targetType = rule?.type ?? activeType;
    setActiveType(targetType);
    setRuleDraft({
      id: rule?.id,
      fromPending: rule?.status === "pending",
      type: targetType,
      scene: rule?.scene && rule.scene !== DEFAULT_SCENES[targetType] ? rule.scene : "",
      text: rule?.text ?? presetText ?? "",
    });
  };

  const saveRuleDraft = async () => {
    if (!ruleDraft) return;
    if (!ruleDraft.text.trim()) {
      setModalError("先写一条具体的创作规矩再保存");
      return;
    }
    const scene = ruleDraft.scene.trim() || DEFAULT_SCENES[ruleDraft.type];
    const text = ruleDraft.text.trim();
    const ok = await runMutation(
      () =>
        ruleDraft.id && ruleDraft.fromPending
          ? decideLoomBotHabitStyleRule(botId, ruleDraft.id, {
              action: "approve",
              scene,
              text,
            })
          : upsertLoomBotHabitStyleRule(botId, {
              id: ruleDraft.id,
              type: ruleDraft.type,
              scene,
              text,
            }),
      "规矩已记住",
      { inModal: true },
    );
    if (ok) {
      setActiveType(ruleDraft.type);
      setRuleDraft(null);
      setModalError(null);
    }
  };

  const pendingBoards = useMemo(
    () => (overview?.visualBoards ?? []).filter((b) => b.status === "pending"),
    [overview],
  );
  const confirmedBoards = useMemo(
    () => (overview?.visualBoards ?? []).filter((b) => b.status === "confirmed"),
    [overview],
  );
  const pendingRules = useMemo(
    () => (overview?.styleRules ?? []).filter((r) => r.status === "pending"),
    [overview],
  );
  const confirmedRulesForType = useMemo(
    () =>
      (overview?.styleRules ?? []).filter(
        (r) => r.status === "confirmed" && r.type === activeType,
      ),
    [overview, activeType],
  );
  const typeCounts = useMemo(() => {
    const counts: Record<LoomHabitRuleType, number> = { image: 0, slides: 0, webpage: 0, text: 0 };
    for (const r of overview?.styleRules ?? []) {
      if (r.status === "confirmed") counts[r.type] += 1;
    }
    return counts;
  }, [overview]);

  const activeTypeChars = useMemo(
    () => confirmedRulesForType.reduce((sum, r) => sum + r.text.length, 0),
    [confirmedRulesForType],
  );

  const ratioChoices = useMemo(() => {
    const current = overview?.toolbox.defaults.imageRatio;
    const list: string[] = [...BASE_ASPECT_RATIOS];
    if (current && !list.includes(current)) list.push(current);
    return list;
  }, [overview?.toolbox.defaults.imageRatio]);

  const formatChoices = useMemo(() => {
    const current = overview?.toolbox.defaults.exportFormat;
    const list: string[] = [...BASE_EXPORT_FORMATS];
    if (current && !list.includes(current)) list.push(current);
    return list;
  }, [overview?.toolbox.defaults.exportFormat]);

  if (habitsQuery.isLoading && !overview) {
    return (
      <div className="space-y-3 py-2" data-testid="loom-bot-habits-loading">
        <div className="h-24 animate-pulse rounded-2xl bg-muted/60" />
        <div className="h-28 animate-pulse rounded-2xl bg-muted/60" />
        <div className="h-24 animate-pulse rounded-2xl bg-muted/60" />
      </div>
    );
  }

  if (habitsQuery.isError || !overview) {
    return (
      <div className="space-y-3 rounded-2xl border border-border/60 bg-card p-5 text-center">
        <p className="text-[13px] text-muted-foreground">暂时没加载出创作习惯</p>
        <button
          type="button"
          onClick={() => void habitsQuery.refetch()}
          className="inline-flex h-8 items-center rounded-full border border-border/70 bg-card px-4 text-[12px] font-medium text-foreground transition-colors hover:bg-secondary"
        >
          重试
        </button>
      </div>
    );
  }

  const totalPending = pendingBoards.length + pendingRules.length;
  const hasAnyConfirmed =
    confirmedBoards.length > 0 || overview.summary.confirmedRulesCount > 0;
  const previewThumbs = overview.summary.previewThumbnails;
  const certifiedCount = overview.summary.certifiedImageCount;
  const showHeroPreviewStrip =
    previewThumbs.length > 0 &&
    (!overview.summary.lastSynthesizedAt || overview.summary.refreshSuggested || !hasAnyConfirmed);

  const hasToolboxItems =
    overview.toolbox.skills.length > 0 ||
    overview.toolbox.templates.length > 0 ||
    overview.toolbox.mutedSkills.length > 0 ||
    overview.toolbox.mutedTemplates.length > 0;

  const renderToolPill = (item: LoomHabitToolItem) => (
    <span
      key={`${item.kind}:${item.id}`}
      className={`inline-flex items-center gap-1 rounded-full border py-1 ps-2.5 pe-1 text-[12px] transition-colors ${
        item.pinned
          ? "border-foreground/30 bg-secondary font-medium text-foreground"
          : "border-border/60 bg-muted/40 text-foreground"
      }`}
    >
      <span className="max-w-[140px] truncate">{item.label}</span>
      {item.useCount > 0 ? (
        <span className="text-[11px] text-muted-foreground tabular-nums">{item.useCount}次</span>
      ) : null}
      <button
        type="button"
        disabled={busy}
        title={item.pinned ? "取消置顶" : "置顶优先使用"}
        aria-label={item.pinned ? `取消置顶 ${item.label}` : `置顶 ${item.label}`}
        onClick={() =>
          void runMutation(() =>
            updateLoomBotHabitToolbox(botId, {
              kind: item.kind,
              id: item.id,
              label: item.label,
              action: item.pinned ? "unpin" : "pin",
            }),
          )
        }
        className={`inline-flex size-5 items-center justify-center rounded-full transition-colors hover:bg-card ${
          item.pinned ? "text-foreground" : "text-muted-foreground"
        }`}
      >
        <Pin className="size-3" />
      </button>
      <button
        type="button"
        disabled={busy}
        title="不再推荐"
        aria-label={`隐藏 ${item.label}`}
        onClick={() =>
          void runMutation(() =>
            updateLoomBotHabitToolbox(botId, {
              kind: item.kind,
              id: item.id,
              label: item.label,
              action: "mute",
            }),
          )
        }
        className="inline-flex size-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
      >
        <X className="size-3" />
      </button>
    </span>
  );

  return (
    <div data-testid="loom-bot-habits-panel" className="space-y-6 pb-4">
      {/* Top Overview & Action Card */}
      <div className="space-y-3.5 rounded-2xl border border-border/60 bg-card p-4 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:shadow-none">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h4 className="text-[14px] font-semibold tracking-tight text-foreground">
              {hasAnyConfirmed ? "助手已记住你的偏好" : "让助手记住你的风格和规矩"}
            </h4>
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              {hasAnyConfirmed
                ? "出图和写内容时会自动按下面确认过的内容来，随时能改。"
                : "总结出的画风和规矩会先给你看，点「记住」后助手干活才会照做。"}
            </p>
          </div>
          {hasAnyConfirmed && !showHeroPreviewStrip ? (
            <button
              type="button"
              data-testid="loom-habits-synthesize"
              disabled={busy}
              onClick={() => void handleSynthesize()}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border/70 bg-card px-3 text-[12px] font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
            >
              <RotateCcw className="size-3" />
              <span>{busy ? "总结中…" : "重新总结"}</span>
            </button>
          ) : null}
        </div>

        {/* Visual strip showing actual certified library images ready to summarize */}
        {showHeroPreviewStrip ? (
          <div className="space-y-2 rounded-xl bg-muted/45 p-2.5">
            <div className="flex items-center justify-between gap-2 px-0.5 text-[11px]">
              <span className="font-medium text-foreground">
                资料库已有 {certifiedCount} 张参考图
              </span>
              <span className="text-muted-foreground">可直接归纳画风</span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {previewThumbs.slice(0, 4).map((src, i) => {
                const showOverflow = i === 3 && certifiedCount > 4;
                return (
                  <div key={src} className="relative overflow-hidden rounded-lg">
                    <ThumbImage
                      src={src}
                      alt={`参考图 ${i + 1}`}
                      className="aspect-[4/3] w-full rounded-lg"
                    />
                    {showOverflow ? (
                      <span className="absolute inset-0 flex items-center justify-center bg-foreground/55 text-[12px] font-semibold text-background tabular-nums">
                        +{certifiedCount - 3}
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {!hasAnyConfirmed || showHeroPreviewStrip ? (
          <button
            type="button"
            data-testid="loom-habits-synthesize"
            disabled={busy}
            onClick={() => void handleSynthesize()}
            className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-full bg-primary px-4 text-[13px] font-medium text-primary-foreground shadow-[0_3px_10px_rgba(20,21,24,0.14)] transition-opacity hover:opacity-90 disabled:opacity-50 dark:shadow-none"
          >
            <Sparkles className="size-3.5" />
            <span>
              {busy
                ? "正在整理你的画风和对话…"
                : overview.summary.lastSynthesizedAt
                  ? "更新总结"
                  : certifiedCount > 0
                    ? "一键从资料库和对话总结"
                    : "从最近对话总结习惯"}
            </span>
          </button>
        ) : null}
      </div>

      {notice ? (
        <div
          role="status"
          data-testid="loom-habits-notice"
          className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-[12px] leading-snug ${
            notice.tone === "error"
              ? "border-destructive/30 bg-destructive/10 text-destructive"
              : "border-border/60 bg-card text-foreground"
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => setNotice(null)}
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        </div>
      ) : null}

      {/* Pending Review Queue — Clear, Visual, Unmistakable */}
      {totalPending > 0 ? (
        <section
          data-testid="loom-habits-pending"
          className="space-y-3 rounded-2xl border border-foreground/15 bg-secondary/50 p-3.5"
        >
          <div className="flex items-center justify-between gap-2 px-0.5">
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-semibold text-foreground">待你确认</span>
              <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-primary-foreground">
                {totalPending}
              </span>
            </div>
            <span className="text-[11px] text-muted-foreground">点「记住」才会生效</span>
          </div>

          <div className="space-y-2.5">
            {pendingBoards.map((board) => (
              <div
                key={board.id}
                data-testid={`loom-habit-pending-board-${board.id}`}
                className="space-y-3 rounded-2xl border border-border/60 bg-card p-3.5 shadow-[0_2px_10px_rgba(20,21,24,0.04)] dark:shadow-none"
              >
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                    画风建议
                  </span>
                  <span className="truncate text-[13px] font-semibold text-foreground">
                    {board.scene}
                  </span>
                </div>

                <AnchorStrip anchors={board.anchorAssets} />

                <p className="text-[12px] leading-relaxed text-muted-foreground">
                  {board.summary}
                </p>

                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runMutation(
                        () =>
                          decideLoomBotHabitVisualBoard(botId, board.id, {
                            action: "approve",
                          }),
                        `已记住「${board.scene}」画风`,
                      )
                    }
                    className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-full bg-primary px-3 text-[12px] font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    <Check className="size-3.5" />
                    <span>记住画风</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void openBoardEditor(board)}
                    className="inline-flex h-8 items-center justify-center rounded-full border border-border/70 bg-card px-3 text-[12px] font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
                  >
                    修改
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runMutation(() =>
                        decideLoomBotHabitVisualBoard(botId, board.id, { action: "ignore" }),
                      )
                    }
                    className="inline-flex h-8 items-center justify-center rounded-full px-2.5 text-[12px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
                  >
                    不要
                  </button>
                </div>
              </div>
            ))}

            {pendingRules.map((rule) => (
              <div
                key={rule.id}
                data-testid={`loom-habit-pending-rule-${rule.id}`}
                className="space-y-2.5 rounded-2xl border border-border/60 bg-card p-3.5 shadow-[0_2px_10px_rgba(20,21,24,0.04)] dark:shadow-none"
              >
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                    {TYPE_LABELS[rule.type]}规矩
                  </span>
                  {rule.scene && rule.scene !== DEFAULT_SCENES[rule.type] ? (
                    <span className="truncate text-[11px] text-muted-foreground">{rule.scene}</span>
                  ) : null}
                </div>

                <p className="text-[13px] font-medium leading-relaxed text-foreground">
                  {rule.text}
                </p>

                {rule.evidence?.quote ? (
                  <p className="border-s-2 border-border ps-2.5 text-[11px] leading-relaxed text-muted-foreground">
                    来自你说过：“{rule.evidence.quote}”
                  </p>
                ) : null}

                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runMutation(
                        () =>
                          decideLoomBotHabitStyleRule(botId, rule.id, { action: "approve" }),
                        "已记住这条规矩",
                      )
                    }
                    className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-full bg-primary px-3 text-[12px] font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    <Check className="size-3.5" />
                    <span>记住这条</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => openRuleEditor(rule)}
                    className="inline-flex h-8 items-center justify-center rounded-full border border-border/70 bg-card px-3 text-[12px] font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
                  >
                    修改
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runMutation(() =>
                        decideLoomBotHabitStyleRule(botId, rule.id, { action: "ignore" }),
                      )
                    }
                    className="inline-flex h-8 items-center justify-center rounded-full px-2.5 text-[12px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
                  >
                    不要
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Section 1: Visual Style Boards (`偏好的画风`) */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <h4 className="text-[13px] font-semibold text-foreground">偏好的画风</h4>
          <button
            type="button"
            disabled={busy}
            onClick={() => void openBoardEditor()}
            className="inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <Plus className="size-3.5" />
            <span>添加画风</span>
          </button>
        </div>

        {confirmedBoards.length === 0 ? (
          <div className="flex items-center justify-between gap-3 rounded-2xl bg-muted/40 px-4 py-3.5">
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              {certifiedCount > 0
                ? "固定几张参考图，以后出图会自动贴近这种画风。"
                : "把满意的作品存进资料库后，就能在这里挑图固定画风。"}
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => void openBoardEditor()}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-border/70 bg-card px-3 text-[12px] font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
            >
              <Plus className="size-3.5" />
              <span>{certifiedCount > 0 ? "挑图新建" : "手动新建"}</span>
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            {confirmedBoards.map((board) => (
              <div
                key={board.id}
                data-testid={`loom-habit-board-${board.id}`}
                className="space-y-2.5 rounded-2xl border border-border/60 bg-card p-3.5 shadow-[0_2px_10px_rgba(20,21,24,0.03)] dark:shadow-none"
              >
                <AnchorStrip anchors={board.anchorAssets} />
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="truncate text-[13px] font-semibold text-foreground">
                      {board.scene}
                    </div>
                    <p className="text-[12px] leading-relaxed text-muted-foreground">
                      {board.summary}
                    </p>
                    {board.avoid ? (
                      <div className="pt-0.5">
                        <span className="inline-flex rounded-full bg-muted/70 px-2.5 py-0.5 text-[11px] text-muted-foreground">
                          避开：{board.avoid}
                        </span>
                      </div>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`编辑 ${board.scene}`}
                      onClick={() => void openBoardEditor(board)}
                      className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                    >
                      <Pencil className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`删除 ${board.scene}`}
                      onClick={() =>
                        void runMutation(
                          () => deleteLoomBotHabitVisualBoard(botId, board.id),
                          `已移除「${board.scene}」`,
                        )
                      }
                      className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Section 2: Creation Rules (`创作规矩`) */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <h4 className="text-[13px] font-semibold text-foreground">创作规矩</h4>
          <button
            type="button"
            disabled={busy}
            onClick={() => openRuleEditor()}
            className="inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <Plus className="size-3.5" />
            <span>写一条</span>
          </button>
        </div>

        {/* Clean Segmented Tabs — only show count when > 0 */}
        <div className="grid grid-cols-4 gap-1 rounded-xl bg-muted/65 p-1">
          {LOOM_HABIT_TYPES.map((type) => {
            const active = activeType === type;
            const count = typeCounts[type];
            return (
              <button
                key={type}
                type="button"
                onClick={() => {
                  setActiveType(type);
                  if (ruleDraft && !ruleDraft.id) {
                    setRuleDraft({ ...ruleDraft, type });
                  }
                }}
                className={`inline-flex h-7 items-center justify-center gap-1 rounded-lg text-[12px] transition-all ${
                  active
                    ? "bg-card font-medium text-foreground shadow-[0_1px_4px_rgba(20,21,24,0.08)] dark:shadow-none"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <span>{TYPE_LABELS[type]}</span>
                {count > 0 ? (
                  <span className="text-[11px] text-muted-foreground tabular-nums">{count}</span>
                ) : null}
              </button>
            );
          })}
        </div>

        {confirmedRulesForType.length === 0 ? (
          <div className="space-y-2.5 rounded-2xl bg-muted/40 p-3.5">
            <p className="text-[12px] text-muted-foreground">
              点一条常见做法直接加上，或点右上角自己写：
            </p>
            <div className="flex flex-wrap gap-1.5">
              {RULE_STARTER_EXAMPLES[activeType].map((example) => (
                <button
                  key={example}
                  type="button"
                  disabled={busy}
                  onClick={() => openRuleEditor(undefined, example)}
                  className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-card px-3 py-1.5 text-start text-[12px] text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary/50"
                >
                  <Plus className="size-3 shrink-0 text-muted-foreground" />
                  <span>{example}</span>
                </button>
              ))}
            </div>
          </div>
        ) : confirmedRulesForType.length > 0 ? (
          <div className="divide-y divide-border/50 overflow-hidden rounded-2xl border border-border/60 bg-card shadow-[0_2px_10px_rgba(20,21,24,0.03)] dark:shadow-none">
            {confirmedRulesForType.map((rule) => (
              <div
                key={rule.id}
                data-testid={`loom-habit-rule-${rule.id}`}
                className="flex items-start justify-between gap-2.5 px-3.5 py-3"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-[13px] leading-relaxed text-foreground">{rule.text}</p>
                  {rule.scene && rule.scene !== DEFAULT_SCENES[rule.type] ? (
                    <span className="inline-flex rounded-full bg-muted/70 px-2 py-0.5 text-[11px] text-muted-foreground">
                      {rule.scene}
                    </span>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    disabled={busy}
                    aria-label="编辑规矩"
                    onClick={() => openRuleEditor(rule)}
                    className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  >
                    <Pencil className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    aria-label="删除规矩"
                    onClick={() =>
                      void runMutation(
                        () => deleteLoomBotHabitStyleRule(botId, rule.id),
                        "已删除这条规矩",
                      )
                    }
                    className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </section>

      {/* Section 3: Compact Defaults & Frequent Tools (`默认偏好`) */}
      <section className="space-y-2.5">
        <div className="px-0.5">
          <h4 className="text-[13px] font-semibold text-foreground">默认偏好</h4>
        </div>

        <div className="space-y-4 rounded-2xl border border-border/60 bg-card p-3.5 shadow-[0_2px_10px_rgba(20,21,24,0.03)] dark:shadow-none">
          {/* Aspect Ratio Pill Selector */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium text-foreground">默认出图比例</span>
              <span className="text-[11px] text-muted-foreground">
                {overview.toolbox.defaults.imageRatio ?? "自动适配"}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="默认出图比例">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runMutation(() =>
                    updateLoomBotHabitToolbox(botId, { defaults: { imageRatio: null } }),
                  )
                }
                className={`h-7 rounded-full px-3 text-[12px] font-medium transition-colors ${
                  !overview.toolbox.defaults.imageRatio
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted/65 text-muted-foreground hover:bg-secondary hover:text-foreground"
                }`}
              >
                自动
              </button>
              {ratioChoices.map((ratio) => {
                const selected = overview.toolbox.defaults.imageRatio === ratio;
                return (
                  <button
                    key={ratio}
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runMutation(() =>
                        updateLoomBotHabitToolbox(botId, { defaults: { imageRatio: ratio } }),
                      )
                    }
                    className={`h-7 rounded-full px-3 text-[12px] font-medium tabular-nums transition-colors ${
                      selected
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted/65 text-muted-foreground hover:bg-secondary hover:text-foreground"
                    }`}
                  >
                    {ratio}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Export Format Pill Selector */}
          <div className="space-y-2 border-t border-border/45 pt-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium text-foreground">常用导出格式</span>
              <span className="text-[11px] text-muted-foreground">
                {overview.toolbox.defaults.exportFormat ?? "按内容自动"}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="常用导出格式">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runMutation(() =>
                    updateLoomBotHabitToolbox(botId, { defaults: { exportFormat: null } }),
                  )
                }
                className={`h-7 rounded-full px-3 text-[12px] font-medium transition-colors ${
                  !overview.toolbox.defaults.exportFormat
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted/65 text-muted-foreground hover:bg-secondary hover:text-foreground"
                }`}
              >
                自动
              </button>
              {formatChoices.map((fmt) => {
                const selected = overview.toolbox.defaults.exportFormat === fmt;
                return (
                  <button
                    key={fmt}
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runMutation(() =>
                        updateLoomBotHabitToolbox(botId, { defaults: { exportFormat: fmt } }),
                      )
                    }
                    className={`h-7 rounded-full px-3 text-[12px] font-medium transition-colors ${
                      selected
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted/65 text-muted-foreground hover:bg-secondary hover:text-foreground"
                    }`}
                  >
                    {fmt}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Frequent Skills & Templates — shown cleanly only when there is actual data */}
          {hasToolboxItems ? (
            <div className="space-y-3 border-t border-border/45 pt-3.5">
              {overview.toolbox.skills.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-medium text-foreground">顺手的技能</span>
                    <span className="text-[11px] text-muted-foreground">点图钉置顶优先调用</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {overview.toolbox.skills.map(renderToolPill)}
                  </div>
                </div>
              ) : null}

              {overview.toolbox.templates.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="text-[12px] font-medium text-foreground">常用模板</div>
                  <div className="flex flex-wrap gap-1.5">
                    {overview.toolbox.templates.map(renderToolPill)}
                  </div>
                </div>
              ) : null}

              {overview.toolbox.mutedSkills.length + overview.toolbox.mutedTemplates.length > 0 ? (
                <div>
                  <button
                    type="button"
                    onClick={() => setShowMutedTools((v) => !v)}
                    className="text-[11px] text-muted-foreground hover:text-foreground"
                  >
                    {showMutedTools
                      ? "收起已隐藏项"
                      : `已隐藏 ${overview.toolbox.mutedSkills.length + overview.toolbox.mutedTemplates.length} 项`}
                  </button>
                  {showMutedTools ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {[...overview.toolbox.mutedSkills, ...overview.toolbox.mutedTemplates].map(
                        (item) => (
                          <button
                            key={`muted:${item.kind}:${item.id}`}
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void runMutation(() =>
                                updateLoomBotHabitToolbox(botId, {
                                  kind: item.kind,
                                  id: item.id,
                                  label: item.label,
                                  action: "unmute",
                                }),
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-muted/40 px-2.5 py-1 text-[11px] text-muted-foreground hover:text-foreground"
                          >
                            <span>{item.label}</span>
                            <span className="text-foreground">恢复</span>
                          </button>
                        ),
                      )}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      {/* Modal 1: Visual Style Board Editor */}
      {boardDraft ? (
        <HabitModalShell
          testId="loom-habit-board-modal"
          title={boardDraft.id ? "修改画风" : "新建一组画风"}
          subtitle="挑几张参考图并简单写明特点，以后出图会自动贴近这种风格"
          maxWidthClass="max-w-[520px]"
          busy={busy}
          error={modalError}
          onClose={() => {
            setBoardDraft(null);
            setModalError(null);
          }}
          onSave={() => void saveBoardDraft()}
          footerLeft={
            boardDraft.anchorAssetIds.length > 0
              ? `已选 ${boardDraft.anchorAssetIds.length} 张参考图`
              : "未选参考图也可以保存"
          }
        >
          <div className="space-y-1.5">
            <label className="text-[12px] font-medium text-foreground">适用场景</label>
            <Input
              value={boardDraft.scene}
              onChange={(e) => {
                setModalError(null);
                setBoardDraft({ ...boardDraft, scene: e.target.value });
              }}
              placeholder="例如：公众号封面、产品海报、插画配图"
              maxLength={LOOM_HABIT_LIMITS.maxSceneLength}
              className="h-10 rounded-xl bg-muted/40 text-[13px]"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-[12px] font-medium text-foreground">画面特点</label>
            <Textarea
              value={boardDraft.summary}
              onChange={(e) => {
                setModalError(null);
                setBoardDraft({ ...boardDraft, summary: e.target.value });
              }}
              placeholder="用一两句话描述风格，例如：暖纸质感插画、低饱和配色、画面偏简洁"
              rows={3}
              maxLength={LOOM_HABIT_LIMITS.maxSummaryLength}
              className="rounded-xl bg-muted/40 text-[13px]"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-[12px] font-medium text-muted-foreground">
              尽量避开（选填）
            </label>
            <Input
              value={boardDraft.avoid}
              onChange={(e) => setBoardDraft({ ...boardDraft, avoid: e.target.value })}
              placeholder="例如：不要高饱和荧光色、不要杂乱背景"
              maxLength={LOOM_HABIT_LIMITS.maxAvoidLength}
              className="h-10 rounded-xl bg-muted/40 text-[13px]"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-[12px]">
              <span className="font-medium text-foreground">选择参考图</span>
              <span className="text-muted-foreground tabular-nums">
                已选 {boardDraft.anchorAssetIds.length}/{LOOM_HABIT_LIMITS.maxAnchorsPerBoard}
              </span>
            </div>
            {loadingImages ? (
              <div className="grid grid-cols-3 gap-2.5">
                <div className="aspect-[4/3] animate-pulse rounded-xl bg-muted/60" />
                <div className="aspect-[4/3] animate-pulse rounded-xl bg-muted/60" />
                <div className="aspect-[4/3] animate-pulse rounded-xl bg-muted/60" />
              </div>
            ) : certifiedImages.length === 0 ? (
              <p className="rounded-xl bg-muted/45 px-3.5 py-3 text-[12px] text-muted-foreground">
                资料库里还没有图片。先把满意的图存入资料库，就能挂在这里当参考。
              </p>
            ) : (
              <div className="grid max-h-60 grid-cols-3 gap-2.5 overflow-y-auto p-0.5">
                {certifiedImages.map((img) => {
                  const selected = boardDraft.anchorAssetIds.includes(img.assetId);
                  return (
                    <button
                      key={img.assetId}
                      type="button"
                      onClick={() => toggleDraftAnchor(img.assetId)}
                      className={`group relative overflow-hidden rounded-xl border text-start transition-all ${
                        selected
                          ? "border-primary ring-2 ring-primary/25"
                          : "border-border/60 hover:border-foreground/30"
                      }`}
                    >
                      <ThumbImage
                        src={img.contentUrl}
                        alt={img.name}
                        className="aspect-[4/3] w-full rounded-none border-0"
                      />
                      {selected ? (
                        <span className="absolute top-1.5 right-1.5 inline-flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm">
                          <Check className="size-3" />
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </HabitModalShell>
      ) : null}

      {/* Modal 2: Creation Rule Editor */}
      {ruleDraft ? (
        <HabitModalShell
          testId="loom-habit-rule-modal"
          title={ruleDraft.id ? "修改创作规矩" : "新增一条创作规矩"}
          subtitle="写清你希望助手怎么做或避开什么，保存后会按对应类型自动生效"
          maxWidthClass="max-w-[460px]"
          busy={busy}
          error={modalError}
          onClose={() => {
            setRuleDraft(null);
            setModalError(null);
          }}
          onSave={() => void saveRuleDraft()}
          footerLeft={
            activeTypeChars > 750
              ? `本类已用 ${activeTypeChars}/${LOOM_HABIT_LIMITS.maxStyleRuleBudgetChars} 字`
              : undefined
          }
        >
          <div className="space-y-1.5">
            <label className="text-[12px] font-medium text-foreground">适用类型</label>
            <div className="grid grid-cols-4 gap-1 rounded-xl bg-muted/65 p-1">
              {LOOM_HABIT_TYPES.map((type) => {
                const selected = ruleDraft.type === type;
                return (
                  <button
                    key={type}
                    type="button"
                    disabled={Boolean(ruleDraft.id && ruleDraft.fromPending)}
                    onClick={() => {
                      setModalError(null);
                      setRuleDraft({ ...ruleDraft, type });
                    }}
                    className={`inline-flex h-8 items-center justify-center rounded-lg text-[12px] transition-all ${
                      selected
                        ? "bg-card font-medium text-foreground shadow-[0_1px_4px_rgba(20,21,24,0.08)] dark:shadow-none"
                        : "text-muted-foreground hover:text-foreground disabled:opacity-50"
                    }`}
                  >
                    {TYPE_LABELS[type]}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[12px] font-medium text-foreground">
              希望助手怎么做 / 别怎么做
            </label>
            <Textarea
              value={ruleDraft.text}
              onChange={(e) => {
                setModalError(null);
                setRuleDraft({ ...ruleDraft, text: e.target.value });
              }}
              placeholder={RULE_PLACEHOLDERS[ruleDraft.type]}
              rows={3}
              maxLength={LOOM_HABIT_LIMITS.maxStyleRuleLength}
              className="rounded-xl bg-muted/40 text-[13px]"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-[12px] font-medium text-muted-foreground">
              适用场景（选填）
            </label>
            <Input
              value={ruleDraft.scene}
              onChange={(e) => setRuleDraft({ ...ruleDraft, scene: e.target.value })}
              placeholder="留空则默认通用，也可填如：内部汇报、海报封面"
              maxLength={LOOM_HABIT_LIMITS.maxSceneLength}
              className="h-10 rounded-xl bg-muted/40 text-[13px]"
            />
          </div>
        </HabitModalShell>
      ) : null}
    </div>
  );
}
