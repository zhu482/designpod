import type {
  LoomBotHabitsOverview,
  LoomHabitAnchorAsset,
  LoomHabitCertifiedImage,
  LoomHabitRuleType,
  LoomHabitStyleRule,
  LoomHabitVisualBoard,
  LoomVisualHabitType,
} from "@designpod/canvas-contracts/habits";
import {
  DESIGNPOD_HABIT_LIMITS,
  DESIGNPOD_VISUAL_HABIT_TYPES,
} from "@designpod/canvas-contracts/habits";
import { Input, Textarea } from "@designpod/ui-web";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Image as ImageIcon, Pencil, Plus, Sparkles, Trash2, X } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useConfirm } from "../../../components/ConfirmDialog";
import {
  decideLoomBotHabitStyleRule,
  decideLoomBotHabitVisualBoard,
  deleteLoomBotHabitStyleRule,
  deleteLoomBotHabitVisualBoard,
  getLoomBotHabits,
  listLoomBotHabitCertifiedImages,
  synthesizeLoomBotHabits,
  updateLoomBotHabitSettings,
  upsertLoomBotHabitStyleRule,
  upsertLoomBotHabitVisualBoard,
} from "../../../lib/loom/loom-habits-client";

const TYPE_LABELS: Record<LoomHabitRuleType, MessageDescriptor> = {
  image: msg`Image`,
  slides: msg`Slides`,
  webpage: msg`Webpage`,
  text: msg`Copy`,
};

const DEFAULT_SCENE_DESCRIPTORS: Record<LoomHabitRuleType, MessageDescriptor> = {
  image: msg`General (Image)`,
  slides: msg`General (Slides)`,
  webpage: msg`General (Webpage)`,
  text: msg`General (Copy)`,
};

const LEGACY_DEFAULT_SCENES: Record<LoomHabitRuleType, string> = {
  image: "图片通用",
  slides: "PPT 通用",
  webpage: "网页通用",
  text: "文案通用",
};

const DEFAULT_HABIT_SCENE_LABELS: Record<string, MessageDescriptor> = {
  灵感参考偏好: msg`Inspiration Reference`,
  网页视觉品质: msg`Webpage Visual Quality`,
  网页结构: msg`Webpage Structure`,
  风格尝试偏好: msg`Style Exploration`,
  常用视觉参考: msg`Frequent Visual References`,
  图像创作: msg`Image Creation`,
  演示汇报: msg`Presentations`,
  网页与界面: msg`Web & UI`,
  文案与表达: msg`Copywriting`,
  图片通用: msg`General (Image)`,
  "PPT 通用": msg`General (Slides)`,
  网页通用: msg`General (Webpage)`,
  文案通用: msg`General (Copy)`,
};

const RULE_PLACEHOLDERS: Record<LoomHabitRuleType, MessageDescriptor> = {
  image: msg`e.g., Prefer 3:4 for social covers and 16:9 for hero banners; keep clean whitespace without text clutter`,
  slides: msg`e.g., Put the key takeaway in each title, max 3 bullets per slide, prefer charts and PPTX export`,
  webpage: msg`e.g., Favor our minimal hairline design system, one clear hero CTA, and generous section spacing`,
  text: msg`e.g., Lead with the conclusion, skip filler, and keep paragraphs short`,
};

const RULE_STARTER_EXAMPLES: Record<LoomHabitRuleType, readonly MessageDescriptor[]> = {
  image: [
    msg`Prefer 3:4 for social posts and 16:9 for wide banners, keeping generous breathing room`,
    msg`Keep generated images clean without long blocks of embedded text`,
    msg`Favor natural soft lighting and matte tactile materials, avoiding oversaturated neon`,
  ],
  slides: [
    msg`Lead every slide title with the core takeaway and keep at most 3 points per slide`,
    msg`Prefer visual charts and split layouts over dense text blocks`,
    msg`Use a restrained light palette with one accent color, commonly exported as PPTX`,
  ],
  webpage: [
    msg`Keep the hero focused on one primary action with generous whitespace between sections`,
    msg`Prefer hairline grids or soft elevated cards over loud background gradients`,
    msg`Use clean sans-serif hierarchy and avoid decorative motion that distracts from reading`,
  ],
  text: [msg`Lead with the conclusion, skip filler`, msg`Keep paragraphs short and scannable`],
};

function cleanAvoidText(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .trim()
    .replace(/^(尽量避免|避免|请避免|忌用|忌|avoid)\s*[:：]?\s*/i, "")
    .trim();
}

function ThumbImage({
  src,
  alt,
  className,
  onBroken,
}: {
  src: string;
  alt: string;
  className: string;
  onBroken?: () => void;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <div
      title={alt}
      className={`flex items-center justify-center overflow-hidden border border-border/45 bg-muted/50 text-muted-foreground ${className}`}
    >
      {!failed ? (
        <img
          src={src}
          alt={alt}
          className="size-full object-cover"
          onError={() => {
            setFailed(true);
            onBroken?.();
          }}
        />
      ) : (
        <ImageIcon className="size-4 opacity-50" />
      )}
    </div>
  );
}

function AnchorStrip({ anchors }: { anchors: readonly LoomHabitAnchorAsset[] }) {
  const [brokenIds, setBrokenIds] = useState<ReadonlySet<string>>(() => new Set());
  const visible = anchors
    .filter((a) => Boolean(a.contentUrl?.trim()) && !brokenIds.has(a.assetId))
    .slice(0, 3);
  if (visible.length === 0) return null;
  const cols =
    visible.length === 1 ? "grid-cols-1" : visible.length === 2 ? "grid-cols-2" : "grid-cols-3";
  const heightClass = visible.length === 1 ? "h-28" : visible.length === 2 ? "h-24" : "h-20";
  return (
    <div className={`grid gap-2 ${cols}`}>
      {visible.map((anchor) => (
        <ThumbImage
          key={anchor.assetId}
          src={anchor.contentUrl}
          alt={anchor.name}
          className={`${heightClass} w-full rounded-xl`}
          onBroken={() =>
            setBrokenIds((prev) => {
              if (prev.has(anchor.assetId)) return prev;
              const next = new Set(prev);
              next.add(anchor.assetId);
              return next;
            })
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
  saveLabel,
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
  const { t } = useLingui();
  const resolvedSaveLabel = saveLabel ?? t`Save & remember`;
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
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"
    >
      <button
        type="button"
        aria-label={t`Close dialog`}
        tabIndex={-1}
        disabled={busy}
        onClick={onClose}
        className="fixed inset-0 bg-foreground/20 backdrop-blur-sm"
      />
      <section
        className={`relative z-10 flex max-h-[86vh] w-full ${maxWidthClass} flex-col overflow-hidden rounded-[16px] border border-border/80 bg-dialog shadow-[0_18px_40px_rgba(20,21,24,0.12),0_2px_6px_rgba(20,21,24,0.04)] dark:shadow-[0_24px_64px_rgba(0,0,0,0.45)]`}
      >
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-border/50 px-5 pt-4 pb-3.5">
          <div className="min-w-0 space-y-0.5">
            <h3 className="text-[16px] font-semibold tracking-tight text-foreground">{title}</h3>
            {subtitle ? (
              <p className="text-label leading-relaxed text-muted-foreground">{subtitle}</p>
            ) : null}
          </div>
          <button
            type="button"
            disabled={busy}
            aria-label={t`Close`}
            onClick={onClose}
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-50"
          >
            <X className="size-4" />
          </button>
        </header>

        <div className="rk-scroll flex-1 space-y-4 overflow-y-auto px-5 py-4">{children}</div>

        <footer className="flex shrink-0 flex-col gap-2.5 border-t border-border/50 bg-muted/20 px-5 py-3.5">
          {error ? (
            <p role="alert" className="text-label text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 text-caption text-muted-foreground">{footerLeft}</div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="inline-flex h-9 items-center rounded-full px-4 text-body-sm font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-50"
              >
                {t`Cancel`}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={onSave}
                className="inline-flex h-9 items-center rounded-full bg-primary px-5 text-body-sm font-medium text-primary-foreground shadow-[0_2px_8px_rgba(20,21,24,0.14)] transition-opacity hover:opacity-90 disabled:opacity-50 dark:shadow-none"
              >
                {busy ? t`Saving…` : resolvedSaveLabel}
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
  const { t, i18n } = useLingui();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const { confirm, dialog: confirmDialog } = useConfirm();
  const [notice, setNotice] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [activeType, setActiveType] = useState<LoomVisualHabitType>("image");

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
      const msg =
        error instanceof Error ? error.message : t`Action failed. Please try again later.`;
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
        if (res.createdBoards > 0) parts.push(t`${res.createdBoards} style boards`);
        if (res.createdRules > 0) parts.push(t`${res.createdRules} rules`);
        const summary = parts.join(", ");
        setNotice({
          tone: "info",
          text: t`Summarized ${summary}. Click "Remember" below to apply.`,
        });
      } else {
        setNotice({
          tone: "info",
          text: t`No new preferences found to review. You can also add them manually below.`,
        });
      }
    } catch (error) {
      setNotice({
        tone: "error",
        text:
          error instanceof Error ? error.message : t`Failed to summarize. Please try again later.`,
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
      if (prev.anchorAssetIds.length >= DESIGNPOD_HABIT_LIMITS.maxAnchorsPerBoard) {
        const maxAnchors = DESIGNPOD_HABIT_LIMITS.maxAnchorsPerBoard;
        setModalError(t`Up to ${maxAnchors} reference images per style board`);
        return prev;
      }
      return { ...prev, anchorAssetIds: [...prev.anchorAssetIds, assetId] };
    });
  };

  const saveBoardDraft = async () => {
    if (!boardDraft) return;
    if (!boardDraft.scene.trim() || !boardDraft.summary.trim()) {
      setModalError(t`Please enter both applicable scenario and visual traits before saving`);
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
      t`Style board remembered`,
      { inModal: true },
    );
    if (ok) {
      setBoardDraft(null);
      setModalError(null);
    }
  };

  const isDefaultScene = (type: LoomHabitRuleType, scene: string) =>
    scene === LEGACY_DEFAULT_SCENES[type] || scene === i18n._(DEFAULT_SCENE_DESCRIPTORS[type]);

  const displayHabitScene = (scene: string): string => {
    const descriptor = DEFAULT_HABIT_SCENE_LABELS[scene];
    return descriptor ? i18n._(descriptor) : scene;
  };

  const openRuleEditor = (rule?: LoomHabitStyleRule, presetText?: string) => {
    setNotice(null);
    setModalError(null);
    setBoardDraft(null);
    const targetType: LoomHabitRuleType = rule?.type ?? activeType;
    if (targetType === "image" || targetType === "slides" || targetType === "webpage") {
      setActiveType(targetType);
    }
    setRuleDraft({
      id: rule?.id,
      fromPending: rule?.status === "pending",
      type: targetType,
      scene: rule?.scene && !isDefaultScene(targetType, rule.scene) ? rule.scene : "",
      text: rule?.text ?? presetText ?? "",
    });
  };

  const saveRuleDraft = async () => {
    if (!ruleDraft) return;
    if (!ruleDraft.text.trim()) {
      setModalError(t`Please write a preference description before saving`);
      return;
    }
    const scene = ruleDraft.scene.trim() || i18n._(DEFAULT_SCENE_DESCRIPTORS[ruleDraft.type]);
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
      t`Preference saved`,
      { inModal: true },
    );
    if (ok) {
      if (
        ruleDraft.type === "image" ||
        ruleDraft.type === "slides" ||
        ruleDraft.type === "webpage"
      ) {
        setActiveType(ruleDraft.type);
      }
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
      (overview?.styleRules ?? []).filter((r) => r.status === "confirmed" && r.type === activeType),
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

  if (habitsQuery.isLoading && !overview) {
    return (
      <div className="space-y-3 py-2" data-testid="loom-bot-habits-loading">
        <div className="h-16 animate-pulse rounded-2xl bg-muted/60" />
        <div className="h-28 animate-pulse rounded-2xl bg-muted/60" />
        <div className="h-28 animate-pulse rounded-2xl bg-muted/60" />
      </div>
    );
  }

  if (habitsQuery.isError || !overview) {
    return (
      <div className="space-y-3 rounded-2xl border border-border/60 bg-card p-5 text-center">
        <p className="text-body-sm text-muted-foreground">{t`Could not load creative habits`}</p>
        <button
          type="button"
          onClick={() => void habitsQuery.refetch()}
          className="inline-flex h-8 items-center rounded-full border border-border/70 bg-card px-4 text-label font-medium text-foreground transition-colors hover:bg-secondary"
        >
          {t`Retry`}
        </button>
      </div>
    );
  }

  const totalPending = pendingBoards.length + pendingRules.length;
  const certifiedCount = overview.summary.certifiedImageCount;
  const autoSummarizeEnabled = overview.autoSummarize !== false;

  return (
    <div data-testid="loom-bot-habits-panel" className="space-y-6 pb-4">
      {/* Top Control Bar: Auto-Summarize Toggle + Run Now */}
      <div className="space-y-2 rounded-2xl border border-border/60 bg-card px-4 py-3 shadow-[0_2px_12px_rgba(20,21,24,0.03)] dark:shadow-none">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              role="switch"
              data-testid="loom-habits-auto-toggle"
              aria-checked={autoSummarizeEnabled}
              aria-label={t`Auto-summarize habits`}
              disabled={busy}
              onClick={() =>
                void runMutation(
                  () =>
                    updateLoomBotHabitSettings(botId, {
                      autoSummarize: !autoSummarizeEnabled,
                    }),
                  autoSummarizeEnabled ? t`Auto-summarize turned off` : t`Auto-summarize turned on`,
                )
              }
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
                autoSummarizeEnabled ? "bg-primary" : "bg-muted-foreground/30"
              }`}
            >
              <span
                className={`inline-block size-3.5 rounded-full bg-background transition-transform ${
                  autoSummarizeEnabled ? "translate-x-[18px]" : "translate-x-[2px]"
                }`}
              />
            </button>
            <span className="truncate text-body-sm font-semibold text-foreground">{t`Auto-summarize`}</span>
          </div>

          <button
            type="button"
            data-testid="loom-habits-synthesize"
            disabled={busy}
            onClick={() => void handleSynthesize()}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-primary px-3.5 text-label font-medium text-primary-foreground shadow-[0_2px_8px_rgba(20,21,24,0.12)] transition-opacity hover:opacity-90 disabled:opacity-50 dark:shadow-none"
          >
            <Sparkles className="size-3.5" />
            <span>{busy ? t`Summarizing…` : t`Summarize now`}</span>
          </button>
        </div>
        <p className="text-caption leading-snug text-muted-foreground">
          {autoSummarizeEnabled
            ? t`Proposes updates from this assistant's assets, usage, and chats for review.`
            : t`Paused. You can still summarize manually anytime.`}
        </p>
      </div>

      {notice ? (
        <div
          role="status"
          data-testid="loom-habits-notice"
          className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-label leading-snug ${
            notice.tone === "error"
              ? "border-destructive/30 bg-destructive/10 text-destructive"
              : "border-border/60 bg-card text-foreground"
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            aria-label={t`Dismiss notice`}
            onClick={() => setNotice(null)}
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        </div>
      ) : null}

      {/* Pending Review Queue: Incremental Add or Conflict Replace */}
      {totalPending > 0 ? (
        <section
          data-testid="loom-habits-pending"
          className="space-y-2.5 rounded-2xl bg-secondary/45 p-3"
        >
          <div className="flex items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2">
              <span className="text-body-sm font-semibold text-foreground">{t`Pending Confirmation`}</span>
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-caption font-medium tabular-nums text-primary-foreground">
                {totalPending}
              </span>
            </div>
            <span className="text-caption text-muted-foreground">{t`Review before applying`}</span>
          </div>

          <div className="space-y-2.5">
            {pendingBoards.map((board) => {
              const sceneLabel = displayHabitScene(board.scene);
              const cleanedAvoid = cleanAvoidText(board.avoid);
              return (
                <div
                  key={board.id}
                  data-testid={`loom-habit-pending-board-${board.id}`}
                  className="space-y-2.5 rounded-2xl border border-border/55 bg-card p-3.5 shadow-[0_1px_6px_rgba(20,21,24,0.03)] dark:shadow-none"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="shrink-0 rounded-md bg-secondary px-2 py-0.5 text-caption font-medium text-muted-foreground">
                      {t`Overall Style`}
                    </span>
                    <span className="min-w-0 text-body-sm font-semibold leading-snug text-foreground">
                      {sceneLabel}
                    </span>
                  </div>

                  <AnchorStrip anchors={board.anchorAssets} />

                  <p className="text-label leading-relaxed text-foreground/85">{board.summary}</p>

                  {cleanedAvoid ? (
                    <div className="rounded-xl bg-muted/50 px-2.5 py-1.5 text-caption leading-relaxed text-muted-foreground">
                      {t`Avoid: ${cleanedAvoid}`}
                    </div>
                  ) : null}

                  {board.evidenceSummary ? (
                    <p className="text-caption leading-relaxed text-muted-foreground/85">
                      {board.evidenceSummary}
                    </p>
                  ) : null}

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
                          t`Remembered "${sceneLabel}" style`,
                        )
                      }
                      className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-full bg-primary px-3 text-label font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                    >
                      <Check className="size-3.5" />
                      <span>{t`Remember style`}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void openBoardEditor(board)}
                      className="inline-flex h-8 items-center justify-center rounded-full border border-border/65 bg-card px-3 text-label font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
                    >
                      {t`Edit`}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runMutation(() =>
                          decideLoomBotHabitVisualBoard(botId, board.id, { action: "ignore" }),
                        )
                      }
                      className="inline-flex h-8 items-center justify-center rounded-full px-2.5 text-label text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
                    >
                      {t`Dismiss`}
                    </button>
                  </div>
                </div>
              );
            })}

            {pendingRules.map((rule) => {
              const typeLabel = i18n._(TYPE_LABELS[rule.type]);
              const isConflict = Boolean(rule.replacesRuleId && rule.replacesText);
              return (
                <div
                  key={rule.id}
                  data-testid={`loom-habit-pending-rule-${rule.id}`}
                  className="space-y-2.5 rounded-2xl border border-border/55 bg-card p-3.5 shadow-[0_1px_6px_rgba(20,21,24,0.03)] dark:shadow-none"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="shrink-0 rounded-md bg-secondary px-2 py-0.5 text-caption font-medium text-muted-foreground">
                      {typeLabel}
                    </span>
                    {isConflict ? (
                      <span className="shrink-0 rounded-md bg-muted px-2 py-0.5 text-caption font-medium text-foreground">
                        {t`Update suggestion`}
                      </span>
                    ) : null}
                    {rule.scene && !isDefaultScene(rule.type, rule.scene) ? (
                      <span className="min-w-0 truncate text-caption text-muted-foreground">
                        {displayHabitScene(rule.scene)}
                      </span>
                    ) : null}
                  </div>

                  {isConflict ? (
                    <div className="space-y-1.5 rounded-xl bg-muted/45 p-2.5 text-label leading-relaxed">
                      <p className="text-muted-foreground line-through">
                        {t`Previous: ${rule.replacesText}`}
                      </p>
                      <p className="font-medium text-foreground">{t`New: ${rule.text}`}</p>
                    </div>
                  ) : (
                    <p className="text-body-sm font-medium leading-relaxed text-foreground">
                      {rule.text}
                    </p>
                  )}

                  {rule.evidence?.quote ? (
                    <p className="border-s-2 border-border ps-2.5 text-caption leading-relaxed text-muted-foreground">
                      {t`From what you said: "${rule.evidence.quote}"`}
                    </p>
                  ) : null}

                  {rule.evidence?.sourceSummary ? (
                    <p className="text-caption leading-relaxed text-muted-foreground/85">
                      {rule.evidence.sourceSummary}
                    </p>
                  ) : null}

                  <div className="flex items-center gap-2 pt-0.5">
                    {isConflict ? (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runMutation(
                              () =>
                                decideLoomBotHabitStyleRule(botId, rule.id, { action: "replace" }),
                              t`Replaced previous preference`,
                            )
                          }
                          className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-full bg-primary px-3 text-label font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                        >
                          <Check className="size-3.5" />
                          <span>{t`Replace existing`}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runMutation(
                              () =>
                                decideLoomBotHabitStyleRule(botId, rule.id, { action: "approve" }),
                              t`Kept both preferences`,
                            )
                          }
                          className="inline-flex h-8 items-center justify-center rounded-full border border-border/65 bg-card px-3 text-label font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
                        >
                          {t`Keep both`}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runMutation(
                              () =>
                                decideLoomBotHabitStyleRule(botId, rule.id, { action: "approve" }),
                              t`Preference remembered`,
                            )
                          }
                          className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-full bg-primary px-3 text-label font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                        >
                          <Check className="size-3.5" />
                          <span>{t`Remember`}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => openRuleEditor(rule)}
                          className="inline-flex h-8 items-center justify-center rounded-full border border-border/65 bg-card px-3 text-label font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
                        >
                          {t`Edit`}
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runMutation(() =>
                          decideLoomBotHabitStyleRule(botId, rule.id, { action: "ignore" }),
                        )
                      }
                      className="inline-flex h-8 items-center justify-center rounded-full px-2.5 text-label text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
                    >
                      {t`Dismiss`}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* Section 1: Overall Preferences (guides default aesthetic tone & reference search direction) */}
      <section className="space-y-2.5">
        <div className="flex items-start justify-between gap-2 px-0.5">
          <div className="min-w-0 space-y-0.5">
            <h4 className="text-body-sm font-semibold text-foreground">{t`Overall Preferences`}</h4>
            <p className="text-caption text-muted-foreground">
              {t`Default aesthetic direction for reference search (flexible).`}
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void openBoardEditor()}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-label font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <Plus className="size-3.5" />
            <span>{t`Add style`}</span>
          </button>
        </div>

        {confirmedBoards.length === 0 ? (
          <div className="flex items-center justify-between gap-3 rounded-2xl bg-muted/40 px-4 py-3.5">
            <p className="text-label leading-relaxed text-muted-foreground">
              {certifiedCount > 0
                ? t`Add a style direction or lock reference images to steer default visual search.`
                : t`Describe your preferred visual direction, or save assets to Library to summarize automatically.`}
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => void openBoardEditor()}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-border/70 bg-card px-3 text-label font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
            >
              <Plus className="size-3.5" />
              <span>{t`Add style`}</span>
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            {confirmedBoards.map((board) => {
              const sceneLabel = displayHabitScene(board.scene);
              const cleanedAvoid = cleanAvoidText(board.avoid);
              return (
                <div
                  key={board.id}
                  data-testid={`loom-habit-board-${board.id}`}
                  className="group space-y-2.5 rounded-2xl border border-border/55 bg-card p-3.5 shadow-[0_1px_6px_rgba(20,21,24,0.02)] dark:shadow-none"
                >
                  <AnchorStrip anchors={board.anchorAssets} />
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-body-sm font-semibold text-foreground">
                          {sceneLabel}
                        </span>
                        {board.palette && board.palette.length > 0 ? (
                          <span className="inline-flex items-center gap-1">
                            {board.palette.slice(0, 4).map((hex) => (
                              <span
                                key={hex}
                                title={hex}
                                className="inline-block size-2.5 rounded-full border border-border/70"
                                style={{ backgroundColor: hex }}
                              />
                            ))}
                          </span>
                        ) : null}
                      </div>
                      <p className="text-label leading-relaxed text-muted-foreground">
                        {board.summary}
                      </p>
                      {cleanedAvoid ? (
                        <div className="pt-0.5">
                          <div className="rounded-lg bg-muted/50 px-2.5 py-1 text-caption leading-relaxed text-muted-foreground">
                            {t`Avoid: ${cleanedAvoid}`}
                          </div>
                        </div>
                      ) : null}
                      {board.evidenceSummary ? (
                        <p className="pt-0.5 text-caption leading-relaxed text-muted-foreground/80">
                          {board.evidenceSummary}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5 opacity-45 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={t`Edit ${sceneLabel}`}
                        onClick={() => void openBoardEditor(board)}
                        className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                      >
                        <Pencil className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={t`Delete ${sceneLabel}`}
                        onClick={async () => {
                          const ok = await confirm({
                            title: t`Delete style "${sceneLabel}"?`,
                            description: t`This will permanently remove it from this assistant's overall preferences and cannot be undone.`,
                            confirmLabel: t`Delete`,
                          });
                          if (!ok) return;
                          void runMutation(
                            () => deleteLoomBotHabitVisualBoard(botId, board.id),
                            t`Removed "${sceneLabel}"`,
                          );
                        }}
                        className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 2: Deliverable Preferences (Image / Slides / Webpage, flexible natural-language entries) */}
      <section className="space-y-2.5">
        <div className="flex items-start justify-between gap-2 px-0.5">
          <div className="min-w-0 space-y-0.5">
            <h4 className="text-body-sm font-semibold text-foreground">
              {t`Deliverable Preferences`}
            </h4>
            <p className="text-caption text-muted-foreground">
              {t`Flexible default tendencies per format.`}
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => openRuleEditor()}
            className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-label font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <Plus className="size-3.5" />
            <span>{t`Add`}</span>
          </button>
        </div>

        {/* Clean 3-Tab Switcher: Image / Slides / Webpage */}
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted/65 p-1">
          {DESIGNPOD_VISUAL_HABIT_TYPES.map((type) => {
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
                className={`inline-flex h-7 items-center justify-center gap-1 rounded-lg text-label transition-all ${
                  active
                    ? "bg-card font-medium text-foreground shadow-[0_1px_4px_rgba(20,21,24,0.08)] dark:shadow-none"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <span>{i18n._(TYPE_LABELS[type])}</span>
                {count > 0 ? (
                  <span className="text-caption text-muted-foreground tabular-nums">{count}</span>
                ) : null}
              </button>
            );
          })}
        </div>

        {confirmedRulesForType.length === 0 ? (
          <div className="space-y-2.5 rounded-2xl bg-muted/40 p-3.5">
            <p className="text-label text-muted-foreground">
              {t`Tap an example to start, or write your own preference above:`}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {RULE_STARTER_EXAMPLES[activeType].map((exampleDescriptor) => {
                const exampleText = i18n._(exampleDescriptor);
                return (
                  <button
                    key={exampleDescriptor.id ?? exampleText}
                    type="button"
                    disabled={busy}
                    onClick={() => openRuleEditor(undefined, exampleText)}
                    className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-card px-3 py-1.5 text-start text-label text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary/50"
                  >
                    <Plus className="size-3 shrink-0 text-muted-foreground" />
                    <span>{exampleText}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="divide-y divide-border/50 overflow-hidden rounded-2xl border border-border/60 bg-card shadow-[0_2px_10px_rgba(20,21,24,0.03)] dark:shadow-none">
            {confirmedRulesForType.map((rule) => (
              <div
                key={rule.id}
                data-testid={`loom-habit-rule-${rule.id}`}
                className="group flex items-start justify-between gap-2.5 px-3.5 py-3"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  {rule.scene && !isDefaultScene(rule.type, rule.scene) ? (
                    <div className="text-caption font-medium text-muted-foreground">
                      {displayHabitScene(rule.scene)}
                    </div>
                  ) : null}
                  <p className="text-body-sm leading-relaxed text-foreground">{rule.text}</p>
                </div>
                <div className="flex shrink-0 items-center gap-0.5 opacity-45 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={t`Edit preference`}
                    onClick={() => openRuleEditor(rule)}
                    className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  >
                    <Pencil className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={t`Delete preference`}
                    onClick={async () => {
                      const ok = await confirm({
                        title: t`Delete this preference?`,
                        description: t`This preference will no longer guide assistant outputs and cannot be undone.`,
                        confirmLabel: t`Delete`,
                      });
                      if (!ok) return;
                      void runMutation(
                        () => deleteLoomBotHabitStyleRule(botId, rule.id),
                        t`Preference deleted`,
                      );
                    }}
                    className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Modal 1: Visual Style Board Editor */}
      {boardDraft ? (
        <HabitModalShell
          testId="loom-habit-board-modal"
          title={boardDraft.id ? t`Edit Style Board` : t`New Style Board`}
          subtitle={t`Pick a few reference images and describe their traits so future outputs match this style`}
          maxWidthClass="max-w-[520px]"
          busy={busy}
          error={modalError}
          onClose={() => {
            setBoardDraft(null);
            setModalError(null);
          }}
          onSave={() => void saveBoardDraft()}
          footerLeft={(() => {
            const count = boardDraft.anchorAssetIds.length;
            return count > 0
              ? t`${count} reference images selected`
              : t`Can be saved without reference images`;
          })()}
        >
          <div className="space-y-1.5">
            <label
              htmlFor="loom-habit-board-scene"
              className="text-label font-medium text-foreground"
            >{t`Applicable Scenario`}</label>
            <Input
              id="loom-habit-board-scene"
              value={boardDraft.scene}
              onChange={(e) => {
                setModalError(null);
                setBoardDraft({ ...boardDraft, scene: e.target.value });
              }}
              placeholder={t`e.g., Blog cover, product poster, editorial illustration`}
              maxLength={DESIGNPOD_HABIT_LIMITS.maxSceneLength}
              className="h-10 rounded-xl bg-muted/40 text-body-sm"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="loom-habit-board-summary"
              className="text-label font-medium text-foreground"
            >{t`Visual Traits`}</label>
            <Textarea
              id="loom-habit-board-summary"
              value={boardDraft.summary}
              onChange={(e) => {
                setModalError(null);
                setBoardDraft({ ...boardDraft, summary: e.target.value });
              }}
              placeholder={t`Describe the style in 1–2 sentences, e.g., warm paper texture illustration, muted palette, clean composition`}
              rows={3}
              maxLength={DESIGNPOD_HABIT_LIMITS.maxSummaryLength}
              className="rounded-xl bg-muted/40 text-body-sm"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="loom-habit-board-avoid"
              className="text-label font-medium text-muted-foreground"
            >{t`Avoid (optional)`}</label>
            <Input
              id="loom-habit-board-avoid"
              value={boardDraft.avoid}
              onChange={(e) => setBoardDraft({ ...boardDraft, avoid: e.target.value })}
              placeholder={t`e.g., Avoid neon colors, cluttered backgrounds`}
              maxLength={DESIGNPOD_HABIT_LIMITS.maxAvoidLength}
              className="h-10 rounded-xl bg-muted/40 text-body-sm"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-label">
              <span className="font-medium text-foreground">{t`Select Reference Images`}</span>
              <span className="text-muted-foreground tabular-nums">
                {(() => {
                  const selectedCount = boardDraft.anchorAssetIds.length;
                  const maxCount = DESIGNPOD_HABIT_LIMITS.maxAnchorsPerBoard;
                  return t`${selectedCount}/${maxCount} selected`;
                })()}
              </span>
            </div>
            {loadingImages ? (
              <div className="grid grid-cols-3 gap-2.5">
                <div className="aspect-[4/3] animate-pulse rounded-xl bg-muted/60" />
                <div className="aspect-[4/3] animate-pulse rounded-xl bg-muted/60" />
                <div className="aspect-[4/3] animate-pulse rounded-xl bg-muted/60" />
              </div>
            ) : certifiedImages.length === 0 ? (
              <p className="rounded-xl bg-muted/45 px-3.5 py-3 text-label text-muted-foreground">
                {t`No images in Library yet. Save images you like to Library first to attach them as references.`}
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

      {/* Modal 2: Deliverable Preference Editor */}
      {ruleDraft ? (
        <HabitModalShell
          testId="loom-habit-rule-modal"
          title={ruleDraft.id ? t`Edit Deliverable Preference` : t`New Deliverable Preference`}
          subtitle={t`Write a flexible default tendency for this deliverable type. The assistant treats it as a reference, not a rigid rule.`}
          maxWidthClass="max-w-[460px]"
          busy={busy}
          error={modalError}
          onClose={() => {
            setRuleDraft(null);
            setModalError(null);
          }}
          onSave={() => void saveRuleDraft()}
          footerLeft={
            activeTypeChars > 900
              ? t`${activeTypeChars}/${DESIGNPOD_HABIT_LIMITS.maxStyleRuleBudgetChars} chars used in this category`
              : undefined
          }
        >
          <div className="space-y-1.5">
            <span className="block text-label font-medium text-foreground">{t`Deliverable Type`}</span>
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted/65 p-1">
              {DESIGNPOD_VISUAL_HABIT_TYPES.map((type) => {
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
                    className={`inline-flex h-8 items-center justify-center rounded-lg text-label transition-all ${
                      selected
                        ? "bg-card font-medium text-foreground shadow-[0_1px_4px_rgba(20,21,24,0.08)] dark:shadow-none"
                        : "text-muted-foreground hover:text-foreground disabled:opacity-50"
                    }`}
                  >
                    {i18n._(TYPE_LABELS[type])}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="loom-habit-rule-text"
              className="text-label font-medium text-foreground"
            >
              {t`Preference details`}
            </label>
            <Textarea
              id="loom-habit-rule-text"
              value={ruleDraft.text}
              onChange={(e) => {
                setModalError(null);
                setRuleDraft({ ...ruleDraft, text: e.target.value });
              }}
              placeholder={i18n._(RULE_PLACEHOLDERS[ruleDraft.type])}
              rows={3}
              maxLength={DESIGNPOD_HABIT_LIMITS.maxStyleRuleLength}
              className="rounded-xl bg-muted/40 text-body-sm"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="loom-habit-rule-scene"
              className="text-label font-medium text-muted-foreground"
            >{t`Topic (optional)`}</label>
            <Input
              id="loom-habit-rule-scene"
              value={ruleDraft.scene}
              onChange={(e) => setRuleDraft({ ...ruleDraft, scene: e.target.value })}
              placeholder={t`e.g., Ratio & framing, visual texture, layout density`}
              maxLength={DESIGNPOD_HABIT_LIMITS.maxSceneLength}
              className="h-10 rounded-xl bg-muted/40 text-body-sm"
            />
          </div>
        </HabitModalShell>
      ) : null}
      {confirmDialog}
    </div>
  );
}
