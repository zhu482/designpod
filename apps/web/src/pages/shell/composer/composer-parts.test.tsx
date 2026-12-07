// @vitest-environment jsdom

import type { ComposerMention } from "@opendesignbot/core";
import { createRef } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ComposerActions, MentionPicker } from "./composer-parts";

vi.mock("@lingui/react/macro", () => ({ useLingui: () => ({ t: String.raw }) }));

async function renderLabels(options: ComposerMention[]) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <MentionPicker
          listboxId="test-mentions"
          options={options}
          activeIndex={0}
          onPick={vi.fn()}
          onHighlight={vi.fn()}
        />,
      ),
    );
    return [...host.querySelectorAll('[role="option"]')].map((option) =>
      option.getAttribute("aria-label"),
    );
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
}

it("adds the visible subtitle to the names of options that share a name", async () => {
  const bot = { kind: "bot", id: "bot-1", name: "Design", subtitle: "Bot" } as const;
  const group = { kind: "group", id: "group-1", name: "Design", subtitle: "Group" } as const;
  const routine = {
    kind: "routine",
    id: "routine-1",
    name: "Notes",
    subtitle: "Every day",
  } as const;
  const withoutSubtitle = { kind: "bot", id: "bot-2", name: "Planner" } as const;
  const uniqueBot = { kind: "bot", id: "bot-3", name: "Writer", subtitle: "Bot" } as const;
  const options: ComposerMention[] = [bot, group, routine, withoutSubtitle, uniqueBot];
  expect(await renderLabels(options)).toEqual([
    "@Design, Bot",
    "@Design, Group",
    "@Notes",
    "@Planner",
    "@Writer",
  ]);
});

it("names the kind of routines and connectors that share a name", async () => {
  const routine = { kind: "routine", id: "routine-1", name: "Sync" } as const;
  const connector = {
    kind: "connector",
    id: "connector-1",
    name: "Sync",
    subtitle: "Needs auth",
  } as const;
  expect(await renderLabels([routine, connector])).toEqual([
    "@Sync, Routine",
    "@Sync, Connector, Needs auth",
  ]);
});

it("merges Stop and Queue Send into a single action button that morphs to Send while running with draft content", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const onSend = vi.fn();
  const onStop = vi.fn();
  const talk = {
    recording: null,
    supported: false,
    start: vi.fn(),
    stop: vi.fn(),
    cancel: vi.fn(),
    toggleLock: vi.fn(),
  } as never;

  try {
    await act(async () =>
      root.render(
        <ComposerActions
          actionsRef={createRef<HTMLDivElement>()}
          talk={talk}
          running={true}
          canQueueSend={true}
          showTalk={false}
          talkDisabled={false}
          sendDisabled={false}
          stopDisabled={false}
          onSend={onSend}
          onStop={onStop}
        />,
      ),
    );

    const queueBtn = host.querySelector<HTMLButtonElement>('[data-testid="composer-queue-send-btn"]');
    const stopBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Stop"]');
    expect(queueBtn).not.toBeNull();
    expect(stopBtn).toBeNull();
    expect(host.querySelectorAll("button")).toHaveLength(1);

    await act(async () => {
      queueBtn!.click();
    });
    expect(onSend).toHaveBeenCalledTimes(1);

    await act(async () =>
      root.render(
        <ComposerActions
          actionsRef={createRef<HTMLDivElement>()}
          talk={talk}
          running={true}
          canQueueSend={false}
          showTalk={false}
          talkDisabled={false}
          sendDisabled={true}
          stopDisabled={false}
          onSend={onSend}
          onStop={onStop}
        />,
      ),
    );
    expect(host.querySelector('[data-testid="composer-queue-send-btn"]')).toBeNull();
    const stopAfterClear = host.querySelector<HTMLButtonElement>('button[aria-label="Stop"]');
    expect(stopAfterClear).not.toBeNull();
    expect(host.querySelectorAll("button")).toHaveLength(1);

    await act(async () => {
      stopAfterClear!.click();
    });
    expect(onStop).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
