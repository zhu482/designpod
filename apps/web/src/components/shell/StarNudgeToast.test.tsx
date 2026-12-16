// @vitest-environment jsdom

import { i18n } from "@lingui/core";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMMUNITY_LINKS } from "./community-links";
import { StarNudgeToast } from "./StarNudgeToast";
import {
  applyMilestone,
  applyNudgeAction,
  emptyStarNudgeState,
  isStarNudgeEligible,
  markImpressionShown,
  markStarNudgeConverted,
  readStarNudgeState,
  recordStarNudgeMilestone,
  STAR_NUDGE_AUTO_DISMISS_COOLDOWN_MS,
  STAR_NUDGE_AUTO_HIDE_MS,
  STAR_NUDGE_SETTLE_DELAY_MS,
  STAR_NUDGE_SNOOZE_MS,
  writeStarNudgeState,
} from "./star-nudge-state";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    i18n,
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
  }),
  Trans: ({ children }: { children?: ReactNode }) => children,
}));

const DAY_MS = 24 * 60 * 60 * 1000;

describe("star-nudge-state", () => {
  it("requires 3 distinct calendar days and 3 outputs before becoming eligible", () => {
    const day1 = Date.parse("2026-12-01T10:00:00");
    const day2 = day1 + DAY_MS;
    const day3 = day1 + 2 * DAY_MS;

    let state = emptyStarNudgeState();
    state = applyMilestone(state, day1);
    state = applyMilestone(state, day1 + 60_000);
    state = applyMilestone(state, day1 + 120_000);
    expect(isStarNudgeEligible(state, day1 + 180_000)).toBe(false);

    state = applyMilestone(state, day2);
    expect(isStarNudgeEligible(state, day2)).toBe(false);

    state = applyMilestone(state, day3);
    expect(isStarNudgeEligible(state, day3)).toBe(true);
  });

  it("enforces 30-day snooze on Maybe later and silences permanently after 2nd impression or explicit dismiss", () => {
    const now = Date.parse("2026-12-10T10:00:00");
    let state = {
      activeDays: ["2026-12-01", "2026-12-05", "2026-12-10"],
      outputCount: 4,
      impressions: 0,
      snoozedUntilMs: null,
      silencedPermanently: false,
    };

    state = markImpressionShown(state);
    state = applyNudgeAction(state, "later", now);
    expect(isStarNudgeEligible(state, now + STAR_NUDGE_SNOOZE_MS - 1)).toBe(false);
    expect(isStarNudgeEligible(state, now + STAR_NUDGE_SNOOZE_MS)).toBe(true);

    state = markImpressionShown(state);
    state = applyNudgeAction(state, "later", now + STAR_NUDGE_SNOOZE_MS);
    expect(state.silencedPermanently).toBe(true);
    expect(isStarNudgeEligible(state, now + 365 * DAY_MS)).toBe(false);

    const dismissed = applyNudgeAction(
      { ...state, impressions: 1, silencedPermanently: false },
      "dismiss",
      now,
    );
    expect(dismissed.silencedPermanently).toBe(true);
  });

  it("applies a 7-day cooldown when ignored and auto-hidden", () => {
    const now = Date.parse("2026-12-10T10:00:00");
    let state = {
      activeDays: ["2026-12-01", "2026-12-05", "2026-12-10"],
      outputCount: 4,
      impressions: 1,
      snoozedUntilMs: null,
      silencedPermanently: false,
    };
    state = applyNudgeAction(state, "auto_hide", now);
    expect(isStarNudgeEligible(state, now + STAR_NUDGE_AUTO_DISMISS_COOLDOWN_MS - 1)).toBe(false);
    expect(isStarNudgeEligible(state, now + STAR_NUDGE_AUTO_DISMISS_COOLDOWN_MS)).toBe(true);
  });
});

describe("StarNudgeToast", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.useFakeTimers();
    (
      globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    window.localStorage.clear();
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  function seedEligibleState() {
    writeStarNudgeState({
      activeDays: ["2026-12-01", "2026-12-05"],
      outputCount: 2,
      impressions: 0,
      snoozedUntilMs: null,
      silencedPermanently: false,
    });
  }

  it("shows 2.5s after an eligible milestone, auto-hides after 30s if ignored, and silences on Star click", async () => {
    seedEligibleState();

    await act(async () => {
      root.render(<StarNudgeToast blocked={false} popoverOpen={false} />);
    });

    await act(async () => {
      recordStarNudgeMilestone("chat_completed");
    });
    expect(host.querySelector('[data-testid="star-nudge-card"]')).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(STAR_NUDGE_SETTLE_DELAY_MS);
    });

    const card = host.querySelector('[data-testid="star-nudge-card"]');
    expect(card).not.toBeNull();
    const cta = host.querySelector<HTMLAnchorElement>('[data-testid="star-nudge-cta"]');
    expect(cta?.href).toBe(COMMUNITY_LINKS.githubUrl);

    // Clicking Maybe later hides the card and sets a 30-day snooze.
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="star-nudge-later"]')?.click();
    });
    expect(host.querySelector('[data-testid="star-nudge-card"]')).toBeNull();
    expect(readStarNudgeState().snoozedUntilMs).not.toBeNull();

    // Advance past 30-day snooze, trigger again, and verify auto-hide after 30s.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STAR_NUDGE_SNOOZE_MS + 1000);
      recordStarNudgeMilestone("artifact_exported");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STAR_NUDGE_SETTLE_DELAY_MS);
    });
    expect(host.querySelector('[data-testid="star-nudge-card"]')).not.toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(STAR_NUDGE_AUTO_HIDE_MS);
    });
    expect(host.querySelector('[data-testid="star-nudge-card"]')).toBeNull();
    expect(readStarNudgeState().silencedPermanently).toBe(true);
  });

  it("stays silent while user is typing or when already converted via the community popover", async () => {
    seedEligibleState();
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();

    await act(async () => {
      root.render(<StarNudgeToast blocked={false} popoverOpen={false} />);
    });

    await act(async () => {
      recordStarNudgeMilestone("chat_completed");
      await vi.advanceTimersByTimeAsync(STAR_NUDGE_SETTLE_DELAY_MS);
    });
    expect(host.querySelector('[data-testid="star-nudge-card"]')).toBeNull();

    input.blur();
    input.remove();

    // Converting via `?` popover permanently prevents the nudge from appearing.
    markStarNudgeConverted();
    await act(async () => {
      recordStarNudgeMilestone("inspiration_added");
      await vi.advanceTimersByTimeAsync(STAR_NUDGE_SETTLE_DELAY_MS);
    });
    expect(host.querySelector('[data-testid="star-nudge-card"]')).toBeNull();
  });
});
