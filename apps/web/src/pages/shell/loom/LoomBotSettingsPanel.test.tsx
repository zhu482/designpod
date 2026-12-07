// @vitest-environment jsdom
import type { Bot } from "@opendesignbot/contracts";
import { flush } from "@opendesignbot/core/test-async";
import type * as UiWeb from "@opendesignbot/ui-web";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const { api, listFilesMock, getLoomBotSkillsMock, saveLoomBotDisabledSkillsMock } = vi.hoisted(
  () => ({
  api: {
    computer: { homeVersions: vi.fn(async () => []) },
    voice: { voices: vi.fn(async () => []) },
    models: {
      credentials: vi.fn(async () => []),
      list: vi.fn(async () => []),
    },
    me: vi.fn(async () => ({})),
    memory: {
      list: vi.fn(async () => [{ id: "doc-1", scope: "bot", botId: "bot-1", path: "Notes.md", content: "hi", revision: 1, updatedAt: "2026-09-01T00:00:00.000Z" }]),
    },
    agentSkills: {
      list: vi.fn(async () => [
        { id: "sk-1", name: "competitor-audit", description: "Audit", source: "user" },
        { id: "sk-2", name: "brand-guidelines", description: "Brand", source: "builtin" },
      ]),
    },
    mcp: {
      servers: {
        list: vi.fn(async () => [
          {
            id: "srv-figma",
            name: "Figma",
            transport: "streamable_http",
            endpoint: "https://mcp.figma.com/mcp",
          },
        ]),
      },
      assignments: {
        list: vi.fn(async () => []),
        replace: vi.fn(async () => [
          { id: "asg-1", botId: "bot-1", serverId: "srv-figma", allowAllTools: true, allowedTools: [] },
        ]),
      },
    },
    usage: {
      breakdown: vi.fn(async () => ({
        totals: { runs: 2, modelCalls: 4, inputTokens: 100, outputTokens: 50, totalTokens: 150, costUsd: 0.12 },
      })),
    },
  },
  listFilesMock: vi.fn(async () => [{ path: "brief.md", size: 2048, mtimeMs: 1, mimeType: "text/markdown" }]),
  getLoomBotSkillsMock: vi.fn(async () => ({})),
  saveLoomBotDisabledSkillsMock: vi.fn(async (_botId: string, names: string[]) => names),
}));

vi.mock("../../../lib/query/rpc", () => ({
  rpc: api,
  rpcForSpace: () => api,
  createSpaceRpc: () => api,
  selectedSpaceId: () => null,
}));

vi.mock("../../../lib/loom/loom-api-client", () => ({
  listLoomAgentFiles: listFilesMock,
  getLoomBotSkills: getLoomBotSkillsMock,
  saveLoomBotDisabledSkills: saveLoomBotDisabledSkillsMock,
}));

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children?: ReactNode }) => children,
  useLingui: () => ({
    t: (parts: TemplateStringsArray, ...values: unknown[]) =>
      parts.reduce((text, part, i) => text + (i ? String(values[i - 1]) : "") + part, ""),
    i18n: { locale: "en" },
  }),
}));

vi.mock("@opendesignbot/ui-web", async (importOriginal) => ({
  OptionSelect: (await importOriginal<typeof UiWeb>()).OptionSelect,
  SectionHeading: ({ variant, ...props }: ComponentProps<"h3"> & { variant?: string }) => (
    <h3 data-variant={variant} {...props} />
  ),
  Button: ({
    variant: _variant,
    size: _size,
    ...props
  }: ComponentProps<"button"> & { variant?: string; size?: string }) => <button {...props} />,
  Input: (props: ComponentProps<"input">) => <input {...props} />,
  Textarea: (props: ComponentProps<"textarea">) => <textarea {...props} />,
  Switch: ({
    checked,
    onCheckedChange,
    ...props
  }: ComponentProps<"button"> & {
    checked?: boolean;
    onCheckedChange?: (checked: boolean) => void;
  }) => (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onCheckedChange?.(!checked)}
      {...props}
    />
  ),
  Popover: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  PopoverTrigger: (props: ComponentProps<"button">) => <button type="button" {...props} />,
  PopoverContent: () => null,
  ListSearchInput: () => null,
}));

vi.mock("./LoomBotHabitsPanel", () => ({
  LoomBotHabitsPanel: () => <div>LoomBotHabitsPanelMock</div>,
}));
vi.mock("../../../lib/loom/loom-habits-client", () => ({
  getLoomBotHabits: vi.fn(async () => ({
    summary: {
      pendingCount: 2,
      confirmedBoardsCount: 1,
      confirmedRulesCount: 1,
      topSkillsCount: 1,
      topTemplatesCount: 0,
      certifiedImageCount: 2,
      newCertifiedImagesSinceSync: 0,
      newMessagesSinceSync: 0,
      refreshSuggested: false,
      lastSynthesizedAt: null,
      previewThumbnails: [],
    },
  })),
}));
vi.mock("../../space/ScratchpadSection", () => ({ ScratchpadSection: () => <div>Scratchpad</div> }));
vi.mock("../../space/KnowledgeSection", () => ({
  KnowledgeSection: () => <div>KnowledgeSectionMock</div>,
}));
vi.mock("../bots/instruction-settings", () => ({
  InstructionSettings: () => <div>InstructionSettingsMock</div>,
}));
vi.mock("../bots/avatar-studio-popover", () => ({ AvatarStudioPopover: () => null }));
vi.mock("../../../components/pages/PagesList", () => ({ PagesList: () => <div>PagesList</div> }));
vi.mock("../../../components/computers/ComputerHomeVersions", () => ({
  ComputerHomeVersions: () => null,
}));

import { LoomBotSettingsPanel } from "./LoomBotSettingsPanel";

const bot = {
  id: "bot-1",
  spaceId: "space-1",
  name: "Launch",
  title: "Go-to-market lead",
  description: "Prepares launch assets",
  instructions: "Helps",
  color: "ink",
  notifyOnFinish: true,
  pinned: false,
  sectionId: null,
  archivedAt: null,
  unread: false,
  parentBotId: null,
  memoryScope: null,
  threadId: "thread-1",
  preview: "",
  status: "idle",
  computerMode: "dedicated",
  fleetManagement: true,
  updatedAt: "2026-09-01T00:00:00.000Z",
  createdAt: "2026-09-01T00:00:00.000Z",
  voiceId: null,
  autoSpeak: false,
  modelProvider: null,
  modelId: null,
  thinkingLevel: null,
  teamChatAmbientEnabled: false,
  teamChatRules: "",
  disabledBuiltinTools: [],
  webhookConfigured: false,
  spawnKey: null,
} as unknown as Bot;

async function renderPanel() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onSave = vi.fn(async () => undefined);
  const onExport = vi.fn(async () => undefined);
  const onClear = vi.fn();
  const onOpenMarketplace = vi.fn();

  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <LoomBotSettingsPanel
          bot={bot}
          routinesCount={2}
          onSave={onSave}
          onExport={onExport}
          onClear={onClear}
          onOpenMarketplace={onOpenMarketplace}
        />
      </QueryClientProvider>,
    );
  });
  await act(flush);
  await act(flush);

  return {
    container,
    onSave,
    onOpenMarketplace,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    },
  };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
});

describe("LoomBotSettingsPanel", () => {
  it("renders grouped sections with live counts and navigates into sub-views", async () => {
    const view = await renderPanel();
    try {
      expect(view.container.textContent).toContain("1 saved");
      expect(view.container.textContent).toContain("2 enabled");
      expect(view.container.textContent).toContain("2 configured");
      expect(view.container.textContent).toContain("1 · 2 KB");

      await act(async () => {
        view.container.querySelector<HTMLButtonElement>('[data-testid="bot-nav-instructions"]')?.click();
      });
      expect(view.container.textContent).toContain("InstructionSettingsMock");

      await act(async () => {
        view.container.querySelector<HTMLButtonElement>('button[aria-label="Back"]')?.click();
      });

      await act(async () => {
        view.container.querySelector<HTMLButtonElement>('[data-testid="bot-nav-memory"]')?.click();
      });
      expect(view.container.textContent).toContain("KnowledgeSectionMock");

      await act(async () => {
        view.container.querySelector<HTMLButtonElement>('button[aria-label="Back"]')?.click();
      });

      expect(view.container.textContent).toContain("2 pending");
      await act(async () => {
        view.container.querySelector<HTMLButtonElement>('[data-testid="bot-nav-habits"]')?.click();
      });
      expect(view.container.textContent).toContain("LoomBotHabitsPanelMock");
    } finally {
      await view.unmount();
    }
  });

  it("toggles per-bot MCP app permissions and Notify me switch", async () => {
    const view = await renderPanel();
    try {
      const notifySwitch = [...view.container.querySelectorAll<HTMLButtonElement>('[role="switch"]')].at(-1)!;
      await act(async () => {
        notifySwitch.click();
      });
      await act(flush);
      expect(view.onSave).toHaveBeenCalledWith({ notifyOnFinish: false });

      await act(async () => {
        view.container.querySelector<HTMLButtonElement>('[data-testid="bot-nav-permissions"]')?.click();
      });
      await act(flush);

      const figmaSwitch = view.container.querySelector<HTMLButtonElement>('[role="switch"]')!;
      await act(async () => {
        figmaSwitch.click();
      });
      await act(flush);

      expect(api.mcp.assignments.replace).toHaveBeenCalledWith({
        botId: "bot-1",
        assignments: [{ serverId: "srv-figma", allowAllTools: true, allowedTools: [] }],
      });
    } finally {
      await view.unmount();
    }
  });

  it("renders localized skill source badges and jumps directly to marketplace skills tab", async () => {
    const view = await renderPanel();
    try {
      await act(async () => {
        view.container.querySelector<HTMLButtonElement>('[data-testid="bot-nav-skills"]')?.click();
      });
      await act(flush);

      expect(view.container.textContent).toContain("Built-in");
      expect(view.container.textContent).toContain("Custom");
      expect(view.container.textContent).not.toContain("builtin");

      const addBtn = [...view.container.querySelectorAll<HTMLButtonElement>("button")].find((btn) =>
        btn.textContent?.includes("Add Skill"),
      );
      expect(addBtn).toBeDefined();
      await act(async () => {
        addBtn?.click();
      });
      expect(view.onOpenMarketplace).toHaveBeenCalledWith("skills");
      expect(view.container.textContent).not.toContain("管理与新建自定义技能");

      const removeBtn = view.container.querySelector<HTMLButtonElement>(
        'button[aria-label="Remove competitor-audit"]',
      );
      expect(removeBtn).toBeDefined();
      getLoomBotSkillsMock.mockResolvedValue({ "bot-1": ["competitor-audit"] });
      await act(async () => {
        removeBtn?.click();
      });
      await act(flush);
      await act(flush);
      expect(saveLoomBotDisabledSkillsMock).toHaveBeenCalledWith("bot-1", ["competitor-audit"]);
      expect(view.container.textContent).toContain("Other workspace skills · 1");

      const enableBtn = [...view.container.querySelectorAll<HTMLButtonElement>("button")].find(
        (btn) => btn.textContent?.trim() === "Enable",
      );
      expect(enableBtn).toBeDefined();
      getLoomBotSkillsMock.mockResolvedValue({});
      await act(async () => {
        enableBtn?.click();
      });
      await act(flush);
      await act(flush);
      expect(saveLoomBotDisabledSkillsMock).toHaveBeenLastCalledWith("bot-1", []);
    } finally {
      await view.unmount();
    }
  });
});
