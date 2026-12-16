export type StarNudgeMilestoneKind =
  | "chat_completed"
  | "artifact_exported"
  | "design_system_extracted"
  | "inspiration_added";

export type StarNudgeAction = "star" | "later" | "dismiss" | "auto_hide";

export interface StarNudgeState {
  activeDays: string[];
  outputCount: number;
  impressions: number;
  snoozedUntilMs: number | null;
  silencedPermanently: boolean;
}

export const STAR_NUDGE_MIN_ACTIVE_DAYS = 3;
export const STAR_NUDGE_MIN_OUTPUTS = 3;
export const STAR_NUDGE_MAX_IMPRESSIONS = 2;
export const STAR_NUDGE_SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;
export const STAR_NUDGE_AUTO_DISMISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
export const STAR_NUDGE_SETTLE_DELAY_MS = 2_500;
export const STAR_NUDGE_AUTO_HIDE_MS = 30_000;

export const STAR_NUDGE_MILESTONE_EVENT = "designpod:star-nudge-milestone" as const;
export const STAR_NUDGE_PREVIEW_EVENT = "designpod:star-nudge-preview" as const;

declare global {
  interface Window {
    __designpodPreviewStarNudge?: () => void;
  }
  interface WindowEventMap {
    "designpod:star-nudge-milestone": CustomEvent<{ kind: StarNudgeMilestoneKind }>;
    "designpod:star-nudge-preview": CustomEvent<undefined>;
  }
}

const STORAGE_KEY = "designpod:community:star-nudge-v1";
const MAX_STORED_DAYS = 14;

export function emptyStarNudgeState(): StarNudgeState {
  return {
    activeDays: [],
    outputCount: 0,
    impressions: 0,
    snoozedUntilMs: null,
    silencedPermanently: false,
  };
}

export function localCalendarDay(nowMs: number = Date.now()): string {
  const date = new Date(nowMs);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function touchActiveDay(state: StarNudgeState, nowMs: number = Date.now()): StarNudgeState {
  const today = localCalendarDay(nowMs);
  if (state.activeDays.includes(today)) return state;
  const nextDays = [...state.activeDays, today].slice(-MAX_STORED_DAYS);
  return { ...state, activeDays: nextDays };
}

export function applyMilestone(state: StarNudgeState, nowMs: number = Date.now()): StarNudgeState {
  const withDay = touchActiveDay(state, nowMs);
  return { ...withDay, outputCount: withDay.outputCount + 1 };
}

export function isStarNudgeEligible(state: StarNudgeState, nowMs: number = Date.now()): boolean {
  if (state.silencedPermanently) return false;
  if (state.impressions >= STAR_NUDGE_MAX_IMPRESSIONS) return false;
  if (state.snoozedUntilMs !== null && nowMs < state.snoozedUntilMs) return false;
  return (
    state.activeDays.length >= STAR_NUDGE_MIN_ACTIVE_DAYS &&
    state.outputCount >= STAR_NUDGE_MIN_OUTPUTS
  );
}

export function markImpressionShown(state: StarNudgeState): StarNudgeState {
  return { ...state, impressions: state.impressions + 1 };
}

export function applyNudgeAction(
  state: StarNudgeState,
  action: StarNudgeAction,
  nowMs: number = Date.now(),
): StarNudgeState {
  if (action === "star" || action === "dismiss") {
    return {
      ...state,
      silencedPermanently: true,
      snoozedUntilMs: null,
    };
  }
  if (state.impressions >= STAR_NUDGE_MAX_IMPRESSIONS) {
    return {
      ...state,
      silencedPermanently: true,
      snoozedUntilMs: null,
    };
  }
  const cooldownMs =
    action === "later" ? STAR_NUDGE_SNOOZE_MS : STAR_NUDGE_AUTO_DISMISS_COOLDOWN_MS;
  return {
    ...state,
    snoozedUntilMs: nowMs + cooldownMs,
  };
}

function isValidDayList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((entry) => typeof entry === "string" && /^\d{4}-\d{2}-\d{2}$/.test(entry))
  );
}

export function readStarNudgeState(): StarNudgeState {
  if (typeof window === "undefined") return emptyStarNudgeState();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyStarNudgeState();
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return emptyStarNudgeState();
    const record = parsed as Record<string, unknown>;
    return {
      activeDays: isValidDayList(record.activeDays)
        ? record.activeDays.slice(-MAX_STORED_DAYS)
        : [],
      outputCount:
        typeof record.outputCount === "number" &&
        Number.isFinite(record.outputCount) &&
        record.outputCount >= 0
          ? Math.floor(record.outputCount)
          : 0,
      impressions:
        typeof record.impressions === "number" &&
        Number.isFinite(record.impressions) &&
        record.impressions >= 0
          ? Math.floor(record.impressions)
          : 0,
      snoozedUntilMs:
        typeof record.snoozedUntilMs === "number" && Number.isFinite(record.snoozedUntilMs)
          ? record.snoozedUntilMs
          : null,
      silencedPermanently: record.silencedPermanently === true,
    };
  } catch {
    return emptyStarNudgeState();
  }
}

export function writeStarNudgeState(state: StarNudgeState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage may be unavailable in restricted contexts.
  }
}

export function recordStarNudgeActiveDay(nowMs: number = Date.now()): StarNudgeState {
  const current = readStarNudgeState();
  const next = touchActiveDay(current, nowMs);
  if (next !== current) writeStarNudgeState(next);
  return next;
}

export function recordStarNudgeMilestone(
  kind: StarNudgeMilestoneKind,
  nowMs: number = Date.now(),
): StarNudgeState {
  const next = applyMilestone(readStarNudgeState(), nowMs);
  writeStarNudgeState(next);
  if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
    window.dispatchEvent(new CustomEvent(STAR_NUDGE_MILESTONE_EVENT, { detail: { kind } }));
  }
  return next;
}

/** Shared with the `?` community popover so clicking Star there permanently silences nudges too. */
export function markStarNudgeConverted(): void {
  const next = applyNudgeAction(readStarNudgeState(), "star");
  writeStarNudgeState(next);
}

export function triggerStarNudgePreview(): void {
  if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
    window.dispatchEvent(new CustomEvent(STAR_NUDGE_PREVIEW_EVENT));
  }
}
