// @vitest-environment jsdom
import type { Bot, Space } from "@designpod/contracts";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMenuState } from "../chat/chat-context-menu";
import { SidebarRoster } from "./sidebar-roster";
import { sidebarGroupsForSpaces } from "./space-sidebar";

vi.mock("@lingui/core", () => ({ i18n: { locale: "en" } }));
vi.mock("@lingui/core/macro", () => ({
  t: (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
  plural: (count: number, forms: { one: string; other: string }) =>
    (count === 1 ? forms.one : forms.other).replace("#", String(count)),
}));
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
  }),
}));

vi.mock("@designpod/ui-web", () => ({
  BotAvatar: () => <span data-testid="bot-avatar" />,
  GroupAvatar: () => <span data-testid="group-avatar" />,
  Button: ({ children, ...props }: ComponentProps<"button">) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
  Collapsible: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  CollapsibleContent: ({ children, className }: { children: ReactNode; className?: string }) => (
    <div className={className}>{children}</div>
  ),
  CollapsibleTrigger: ({
    children,
    ...props
  }: ComponentProps<"button"> & { children?: ReactNode }) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
  ContextMenu: ({ children }: { children: ReactNode }) => <>{children}</>,
  ContextMenuContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ContextMenuItem: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ContextMenuTrigger: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({
    children,
    ...props
  }: ComponentProps<"div"> & { render?: ReactNode; children?: ReactNode }) => {
    const { render: _render, ...rest } = props;
    return <div {...rest}>{children}</div>;
  },
  TooltipContent: ({ children }: { children: ReactNode }) => (
    <div data-testid="tooltip-content">{children}</div>
  ),
}));

vi.mock("../../../components/IconTooltip", () => ({
  IconTooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("../chat/chat-context-menu", () => ({
  ChatMenu: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function makeBot(overrides: Partial<Space["bots"][number]>): Space["bots"][number] {
  return {
    id: "bot-1",
    spaceId: "space-shared",
    name: "Chief",
    title: "",
    color: "blue",
    avatarSet: "organic",
    notifyOnFinish: true,
    pinned: false,
    sectionId: null,
    unread: false,
    snoozedUntil: null,
    parentBotId: null,
    preview: "",
    status: "idle",
    runErrorId: null,
    updatedAt: "2026-12-15T12:00:00.000Z",
    ...overrides,
  };
}

function renderRoster(spaces: Space[], density: "comfortable" | "compact" = "comfortable") {
  const sidebarGroups = sidebarGroupsForSpaces(spaces, "");
  act(() => {
    root.render(
      <SidebarRoster
        sidebarGroups={sidebarGroups}
        collapsedSidebarSections={new Set()}
        bootstrapMe={{ spaceId: spaces[0]?.id ?? "space-shared" }}
        botSections={[]}
        spaces={spaces}
        rosterDropKey={null}
        setRosterDropKey={vi.fn()}
        rosterDropAction={vi.fn(() => null)}
        applyRosterDrop={vi.fn()}
        openSpaceChat={vi.fn()}
        openSpaceSettings={vi.fn()}
        setRenameSectionTarget={vi.fn()}
        setDeleteSectionTarget={vi.fn()}
        toggleSidebarSection={vi.fn()}
        inGroup={false}
        active={{ id: "bot-1" } as Pick<Bot, "id">}
        activeGroup={undefined}
        botsSidebarDensity={density}
        dismissedRunErrorIds={new Set()}
        displayedRunError={null}
        draggedBotId={null}
        setDraggedBotId={vi.fn()}
        chatMenu={{} as ChatMenuState}
        reorderRosterBot={vi.fn()}
        activeSnapshot={null}
      />,
    );
  });
}

describe("SidebarRoster multiplayer indicators", () => {
  const alice = { id: "u-alice", name: "Alice", image: "https://cdn.example/alice.png" };
  const bob = { id: "u-bob", name: "Bob", image: null };
  const carol = { id: "u-carol", name: "Carol", image: null };

  it("shows shared Users badge + member count even on a lone shared space and renders creator & speakers", () => {
    const spaces: Space[] = [
      {
        id: "space-shared",
        name: "Studio Team",
        isDefault: false,
        hasContent: true,
        shared: true,
        memberCount: 3,
        bots: [
          makeBot({
            id: "bot-1",
            name: "Chief",
            preview: "Latest direction ready",
            createdBy: alice,
            participants: [bob, alice, carol],
          }),
          makeBot({
            id: "bot-2",
            name: "Brand Helper",
            preview: "",
            createdBy: alice,
          }),
        ],
        groups: [],
        externalConversations: [],
        botSections: [],
      },
    ];

    renderRoster(spaces, "comfortable");

    const countEl = container.querySelector('[data-testid="space-member-count"]');
    expect(countEl?.textContent).toBe("3");

    const rows = [...container.querySelectorAll('[data-testid="roster-bot-people"]')];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("Bob, Alice +1");
    expect(rows[0]?.querySelectorAll("img")).toHaveLength(1);
    expect(rows[1]?.textContent).toContain("Created by Alice");
  });

  it("omits BotPeopleRow in compact density", () => {
    const spaces: Space[] = [
      {
        id: "space-shared",
        name: "Studio Team",
        isDefault: false,
        hasContent: true,
        shared: true,
        memberCount: 2,
        bots: [makeBot({ id: "bot-1", createdBy: alice, participants: [alice] })],
        groups: [],
        externalConversations: [],
        botSections: [],
      },
    ];

    renderRoster(spaces, "compact");
    expect(container.querySelector('[data-testid="roster-bot-people"]')).toBeNull();
  });
});
