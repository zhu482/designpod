// @vitest-environment jsdom
import type { LoomBotHabitsOverview } from "@loom/contracts/habits";
import { flush } from "@opendesignbot/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const {
  getLoomBotHabitsMock,
  synthesizeLoomBotHabitsMock,
  updateLoomBotHabitToolboxMock,
  decideLoomBotHabitVisualBoardMock,
  upsertLoomBotHabitStyleRuleMock,
  listLoomBotHabitCertifiedImagesMock,
} = vi.hoisted(() => ({
  getLoomBotHabitsMock: vi.fn(),
  synthesizeLoomBotHabitsMock: vi.fn(),
  updateLoomBotHabitToolboxMock: vi.fn(),
  decideLoomBotHabitVisualBoardMock: vi.fn(),
  upsertLoomBotHabitStyleRuleMock: vi.fn(),
  listLoomBotHabitCertifiedImagesMock: vi.fn(async () => []),
}));

vi.mock("../../../lib/loom/loom-habits-client", () => ({
  getLoomBotHabits: getLoomBotHabitsMock,
  synthesizeLoomBotHabits: synthesizeLoomBotHabitsMock,
  updateLoomBotHabitToolbox: updateLoomBotHabitToolboxMock,
  decideLoomBotHabitVisualBoard: decideLoomBotHabitVisualBoardMock,
  deleteLoomBotHabitVisualBoard: vi.fn(),
  upsertLoomBotHabitVisualBoard: vi.fn(),
  decideLoomBotHabitStyleRule: vi.fn(),
  deleteLoomBotHabitStyleRule: vi.fn(),
  upsertLoomBotHabitStyleRule: upsertLoomBotHabitStyleRuleMock,
  listLoomBotHabitCertifiedImages: listLoomBotHabitCertifiedImagesMock,
}));

vi.mock("@opendesignbot/ui-web", () => ({
  Input: (props: ComponentProps<"input">) => <input {...props} />,
  Textarea: (props: ComponentProps<"textarea">) => <textarea {...props} />,
}));

import { LoomBotHabitsCard } from "./LoomBotHabitsCard";
import { LoomBotHabitsPanel } from "./LoomBotHabitsPanel";

function makeOverview(overrides?: Partial<LoomBotHabitsOverview>): LoomBotHabitsOverview {
  return {
    botId: "chief",
    spaceId: "space-1",
    revision: 1,
    updatedAt: Date.now(),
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

      expect(container.textContent).toContain("创作习惯");
      expect(container.textContent).toContain("1 条新总结的偏好等你确认");
      expect(
        container.querySelector('[data-testid="hub-habits-pending-badge"]')?.textContent,
      ).toContain("1 待确认");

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

  it("approves pending visual boards, lets users pick ratio pills & starter rule chips, and pins skills", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const initial = makeOverview();
    const approved = makeOverview({
      visualBoards: [{ ...initial.visualBoards[0]!, status: "confirmed" }],
      summary: {
        ...initial.summary,
        pendingCount: 0,
        pendingBoardsCount: 0,
        confirmedBoardsCount: 1,
      },
    });
    getLoomBotHabitsMock.mockResolvedValue(initial);
    decideLoomBotHabitVisualBoardMock.mockResolvedValue(approved);
    updateLoomBotHabitToolboxMock.mockResolvedValue(approved);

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

      // Zero internal jargon leaked onto UI
      expect(container.textContent).not.toContain("独立于指令与记忆");
      expect(container.textContent).not.toContain("自动统计");
      expect(container.textContent).not.toContain("0/1000");

      // Pending visual board review
      expect(container.querySelector('[data-testid="loom-habits-pending"]')).not.toBeNull();
      expect(container.textContent).toContain("封面插画");

      const approveBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find((btn) =>
        btn.textContent?.includes("记住画风"),
      );
      expect(approveBtn).toBeDefined();
      await act(async () => {
        approveBtn?.click();
      });
      await act(flush);
      expect(decideLoomBotHabitVisualBoardMock).toHaveBeenCalledWith("chief", "vb_pending_1", {
        action: "approve",
      });
      expect(container.querySelector('[data-testid="loom-habits-pending"]')).toBeNull();

      // Starter example chip on empty image tab opens centered portal modal (not nested inside panel)
      const starterChip = [...container.querySelectorAll<HTMLButtonElement>("button")].find((btn) =>
        btn.textContent?.includes("画面保留留白与呼吸感"),
      );
      expect(starterChip).toBeDefined();
      await act(async () => {
        starterChip?.click();
      });
      const ruleModal = document.body.querySelector('[data-testid="loom-habit-rule-modal"]');
      expect(ruleModal).not.toBeNull();
      expect(container.querySelector('[data-testid="loom-habit-rule-modal"]')).toBeNull();
      const textarea = ruleModal?.querySelector<HTMLTextAreaElement>("textarea");
      expect(textarea?.value).toBe("画面保留留白与呼吸感");

      // Close rule modal
      await act(async () => {
        ruleModal?.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')?.click();
      });
      expect(document.body.querySelector('[data-testid="loom-habit-rule-modal"]')).toBeNull();

      // Open visual board modal via 「添加画风」
      const addBoardBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find((btn) =>
        btn.textContent?.includes("添加画风"),
      );
      expect(addBoardBtn).toBeDefined();
      await act(async () => {
        addBoardBtn?.click();
      });
      await act(flush);
      const boardModal = document.body.querySelector('[data-testid="loom-habit-board-modal"]');
      expect(boardModal).not.toBeNull();
      expect(container.querySelector('[data-testid="loom-habit-board-modal"]')).toBeNull();
      await act(async () => {
        boardModal?.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')?.click();
      });
      expect(document.body.querySelector('[data-testid="loom-habit-board-modal"]')).toBeNull();

      // Switch to PPT tab and verify confirmed rule is shown
      const slidesTab = [...container.querySelectorAll<HTMLButtonElement>("button")].find((btn) =>
        btn.textContent?.includes("PPT"),
      );
      expect(slidesTab).toBeDefined();
      await act(async () => {
        slidesTab?.click();
      });
      expect(container.textContent).toContain("每页不超过 3 个要点");

      // Click aspect ratio pill (3:4)
      const ratioBtn = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
        (btn) => btn.textContent?.trim() === "3:4",
      );
      expect(ratioBtn).toBeDefined();
      await act(async () => {
        ratioBtn?.click();
      });
      await act(flush);
      expect(updateLoomBotHabitToolboxMock).toHaveBeenCalledWith("chief", {
        defaults: { imageRatio: "3:4" },
      });

      // Pin skill in toolbox
      const pinBtn = container.querySelector<HTMLButtonElement>('button[aria-label="置顶 海报设计"]');
      expect(pinBtn).not.toBeNull();
      await act(async () => {
        pinBtn?.click();
      });
      await act(flush);
      expect(updateLoomBotHabitToolboxMock).toHaveBeenCalledWith("chief", {
        kind: "skill",
        id: "poster-craft",
        label: "海报设计",
        action: "pin",
      });
    } finally {
      await act(async () => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });
});
