// @vitest-environment jsdom

import type { LoomBotHabitsOverview } from "@designpod/canvas-contracts/habits";
import { flush } from "@designpod/core/test-async";
import { i18n } from "@lingui/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const {
  getLoomBotHabitsMock,
  synthesizeLoomBotHabitsMock,
  updateLoomBotHabitSettingsMock,
  decideLoomBotHabitVisualBoardMock,
  decideLoomBotHabitStyleRuleMock,
  upsertLoomBotHabitStyleRuleMock,
  listLoomBotHabitCertifiedImagesMock,
} = vi.hoisted(() => ({
  getLoomBotHabitsMock: vi.fn(),
  synthesizeLoomBotHabitsMock: vi.fn(),
  updateLoomBotHabitSettingsMock: vi.fn(),
  decideLoomBotHabitVisualBoardMock: vi.fn(),
  decideLoomBotHabitStyleRuleMock: vi.fn(),
  upsertLoomBotHabitStyleRuleMock: vi.fn(),
  listLoomBotHabitCertifiedImagesMock: vi.fn(async () => []),
}));

vi.mock("../../../lib/loom/loom-habits-client", () => ({
  getLoomBotHabits: getLoomBotHabitsMock,
  synthesizeLoomBotHabits: synthesizeLoomBotHabitsMock,
  updateLoomBotHabitSettings: updateLoomBotHabitSettingsMock,
  updateLoomBotHabitToolbox: vi.fn(),
  decideLoomBotHabitVisualBoard: decideLoomBotHabitVisualBoardMock,
  deleteLoomBotHabitVisualBoard: vi.fn(),
  upsertLoomBotHabitVisualBoard: vi.fn(),
  decideLoomBotHabitStyleRule: decideLoomBotHabitStyleRuleMock,
  deleteLoomBotHabitStyleRule: vi.fn(),
  upsertLoomBotHabitStyleRule: upsertLoomBotHabitStyleRuleMock,
  listLoomBotHabitCertifiedImages: listLoomBotHabitCertifiedImagesMock,
}));

vi.mock("@designpod/ui-web", () => ({
  Input: (props: ComponentProps<"input">) => <input {...props} />,
  Textarea: (props: ComponentProps<"textarea">) => <textarea {...props} />,
}));

import { LoomBotHabitsCard } from "./LoomBotHabitsCard";
import { LoomBotHabitsPanel } from "./LoomBotHabitsPanel";

i18n.activate("en");

function makeOverview(overrides?: Partial<LoomBotHabitsOverview>): LoomBotHabitsOverview {
  return {
    botId: "chief",
    spaceId: "space-1",
    revision: 1,
    updatedAt: Date.now(),
    autoSummarize: true,
    toolbox: {
      skills: [
        {
          kind: "skill",
          id: "poster-craft",
          label: "海报设计",
          score: 8,
          useCount: 4,
          savedCount: 1,
          pinned: false,
          muted: false,
          lastUsedAt: Date.now(),
        },
      ],
      templates: [],
      mutedSkills: [],
      mutedTemplates: [],
      defaults: { imageRatio: "16:9", exportFormat: "PNG" },
    },
    visualBoards: [
      {
        id: "vb_pending_1",
        scene: "封面插画",
        summary: "低饱和暖纸插画，左侧留白",
        avoid: "不用霓虹色",
        anchorAssets: [
          {
            assetId: "pa_1",
            versionId: "v_1",
            name: "暖纸封面 01",
            contentUrl: "/api/loom/files/personal-asset/pa_1",
            tags: ["低饱和"],
          },
        ],
        status: "pending",
        source: "auto",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ],
    styleRules: [
      {
        id: "sr_confirmed_1",
        type: "slides",
        scene: "内部汇报",
        text: "每页不超过 3 个要点",
        status: "confirmed",
        source: "manual",
        evidence: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ],
    summary: {
      pendingCount: 1,
      pendingBoardsCount: 1,
      pendingRulesCount: 0,
      confirmedBoardsCount: 0,
      confirmedRulesCount: 1,
      topSkillsCount: 1,
      topTemplatesCount: 0,
      certifiedImageCount: 5,
      newCertifiedImagesSinceSync: 0,
      newMessagesSinceSync: 0,
      refreshSuggested: false,
      lastSynthesizedAt: Date.now(),
      previewThumbnails: ["/api/loom/files/personal-asset/pa_1"],
    },
    ...overrides,
  };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
});

describe("LoomBotHabitsCard & LoomBotHabitsPanel", () => {
  it("renders human-friendly pending state on WorkspaceHub card and fires onOpen", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    getLoomBotHabitsMock.mockResolvedValue(makeOverview());
    const onOpen = vi.fn();
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    try {
      await act(async () => {
        root.render(
          <QueryClientProvider client={client}>
            <LoomBotHabitsCard botId="chief" onOpen={onOpen} />
          </QueryClientProvider>,
        );
      });
      await act(flush);
      await act(flush);

      expect(container.textContent).toContain("Creative Habits");
      expect(container.textContent).toContain(
        "1 newly summarized preferences awaiting confirmation",
      );
      expect(
        container.querySelector('[data-testid="hub-habits-pending-badge"]')?.textContent,
      ).toContain("1 pending");

      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-testid="hub-habits-card"]')?.click();
      });
      expect(onOpen).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });

  it("toggles auto-summarize, approves pending visual styles, replaces conflicting rules, and renders 3 flexible deliverable tabs", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const initial = makeOverview({
      styleRules: [
        {
          id: "sr_confirmed_1",
          type: "slides",
          scene: "内部汇报",
          text: "每页不超过 3 个要点",
          status: "confirmed",
          source: "manual",
          evidence: null,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
        {
          id: "sr_pending_conflict",
          type: "image",
          scene: "画幅与构图",
          text: "常规配图优先 3:4 竖版，四周留白",
          replacesRuleId: "sr_old_ratio",
          replacesText: "默认 16:9 横版构图",
          status: "pending",
          source: "auto",
          evidence: { sourceSummary: "近 6 次生成均为 3:4" },
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      ],
      summary: {
        ...makeOverview().summary,
        pendingCount: 2,
        pendingBoardsCount: 1,
        pendingRulesCount: 1,
      },
    });
    const afterToggle = makeOverview({ ...initial, autoSummarize: false });
    const afterReplace = makeOverview({
      autoSummarize: false,
      visualBoards: [{ ...initial.visualBoards[0]!, status: "confirmed" }],
      styleRules: [
        initial.styleRules[0]!,
        {
          ...initial.styleRules[1]!,
          status: "confirmed",
          replacesRuleId: undefined,
          replacesText: undefined,
        },
      ],
      summary: {
        ...initial.summary,
        pendingCount: 0,
        pendingBoardsCount: 0,
        pendingRulesCount: 0,
        confirmedBoardsCount: 1,
        confirmedRulesCount: 2,
      },
    });
    getLoomBotHabitsMock.mockResolvedValue(initial);
    updateLoomBotHabitSettingsMock.mockResolvedValue(afterToggle);
    decideLoomBotHabitVisualBoardMock.mockResolvedValue(afterToggle);
    decideLoomBotHabitStyleRuleMock.mockResolvedValue(afterReplace);

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    try {
      await act(async () => {
        root.render(
          <QueryClientProvider client={client}>
            <LoomBotHabitsPanel botId="chief" />
          </QueryClientProvider>,
        );
      });
      await act(flush);
      await act(flush);

      // Zero internal jargon, no rigid Default Aspect Ratio block, no Copy tab
      expect(container.textContent).not.toContain("Default Aspect Ratio");
      expect(container.textContent).not.toContain("Preferred Export Format");
      expect(container.textContent).toContain("Overall Preferences");
      expect(container.textContent).toContain("Deliverable Preferences");

      // Toggle Auto-summarize switch
      const autoSwitch = container.querySelector<HTMLButtonElement>(
        '[data-testid="loom-habits-auto-toggle"]',
      );
      expect(autoSwitch?.getAttribute("aria-checked")).toBe("true");
      await act(async () => {
        autoSwitch?.click();
      });
      await act(flush);
      expect(updateLoomBotHabitSettingsMock).toHaveBeenCalledWith("chief", {
        autoSummarize: false,
      });

      // Pending conflict card shows previous vs new and offers Replace existing
      expect(container.textContent).toContain("默认 16:9 横版构图");
      const replaceBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find((btn) =>
        btn.textContent?.includes("Replace existing"),
      );
      expect(replaceBtn).toBeDefined();
      await act(async () => {
        replaceBtn?.click();
      });
      await act(flush);
      expect(decideLoomBotHabitStyleRuleMock).toHaveBeenCalledWith("chief", "sr_pending_conflict", {
        action: "replace",
      });
      expect(container.querySelector('[data-testid="loom-habits-pending"]')).toBeNull();

      // Switch to Slides tab and verify confirmed rule is shown
      const slidesTab = [...container.querySelectorAll<HTMLButtonElement>("button")].find((btn) =>
        btn.textContent?.includes("Slides"),
      );
      expect(slidesTab).toBeDefined();
      await act(async () => {
        slidesTab?.click();
      });
      expect(container.textContent).toContain("每页不超过 3 个要点");
    } finally {
      await act(async () => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });

  it("maps default habit scene keys to localized labels on render", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    getLoomBotHabitsMock.mockResolvedValue(
      makeOverview({
        visualBoards: [
          {
            id: "vb_default_scene",
            scene: "常用视觉参考",
            summary: "Clean editorial composition",
            avoid: "",
            anchorAssets: [],
            status: "pending",
            source: "auto",
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
        ],
        styleRules: [
          {
            id: "sr_default_scene",
            type: "image",
            scene: "灵感参考偏好",
            text: "Prefer warm paper texture",
            status: "confirmed",
            source: "auto",
            evidence: null,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
        ],
      }),
    );

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    try {
      await act(async () => {
        root.render(
          <QueryClientProvider client={client}>
            <LoomBotHabitsPanel botId="chief" />
          </QueryClientProvider>,
        );
      });
      await act(flush);
      await act(flush);

      expect(container.textContent).toContain("Frequent Visual References");
      expect(container.textContent).toContain("Inspiration Reference");
      expect(container.textContent).not.toContain("常用视觉参考");
      expect(container.textContent).not.toContain("灵感参考偏好");
    } finally {
      await act(async () => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });
});
