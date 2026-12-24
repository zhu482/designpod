// @vitest-environment jsdom

import type { ThreadMessage } from "@designpod/contracts";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((acc, part, idx) => acc + part + (values[idx] ?? ""), ""),
  }),
}));

import { SubagentHeaderPill } from "./SubagentHeaderPill";
import { extractThreadSubagents } from "./subagent-utils";

function makeMessage(
  id: string,
  createdAt: string,
  block: Extract<ThreadMessage["blocks"][number], { kind: "subagent" }>,
): ThreadMessage {
  return {
    id,
    seq: 1,
    threadId: "t-1",
    role: "bot",
    botId: "bot-1",
    createdAt,
    blocks: [block],
  };
}

describe("extractThreadSubagents & SubagentHeaderPill", () => {
  const now = new Date("2026-12-24T17:00:00");
  const messages: ThreadMessage[] = [
    makeMessage("m-old", "2026-12-20T10:15:00", {
      kind: "subagent",
      agentId: "a-old",
      name: "Old audit",
      task: "Audit legacy assets",
      status: "completed",
      result: "Done auditing legacy assets",
    }),
    makeMessage("m-yday", "2026-12-23T15:30:00", {
      kind: "subagent",
      agentId: "a-yday",
      name: "Yesterday cover",
      task: "Generate cover variants",
      status: "completed",
      result: "Built 2 cover options",
    }),
    makeMessage("m-today", "2026-12-24T16:28:00", {
      kind: "subagent",
      agentId: "a-today",
      name: "Motion audit",
      task: "Check hero spring curves",
      status: "completed",
      result: "Verified 60fps transitions",
    }),
    makeMessage("m-run", "2026-12-24T16:59:00", {
      kind: "subagent",
      agentId: "a-run",
      name: "Mobile QA",
      task: "Inspect 390px layout",
      status: "running",
      access: "read_only",
    }),
  ];

  it("buckets entries into running, today, yesterday and earlier in newest-first order", () => {
    const entries = extractThreadSubagents(messages, now);
    expect(entries.map((e) => [e.messageId, e.bucket])).toEqual([
      ["m-run", "running"],
      ["m-today", "today"],
      ["m-yday", "yesterday"],
      ["m-old", "earlier"],
    ]);
  });

  it("renders stacked trigger pill, opens collapsible time-grouped popover, and fires select/stop", () => {
    const entries = extractThreadSubagents(messages, now);
    const onSelect = vi.fn();
    const onStop = vi.fn(async () => ({ ok: true }));
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    flushSync(() =>
      root.render(
        <SubagentHeaderPill entries={entries} onSelectEntry={onSelect} onStopEntry={onStop} />,
      ),
    );

    const trigger = container.querySelector<HTMLButtonElement>(
      '[data-testid="subagent-header-pill"]',
    );
    expect(trigger).not.toBeNull();
    expect(trigger?.textContent).toContain("1/4");

    flushSync(() => trigger?.click());
    const popover = document.querySelector('[data-testid="subagent-header-popover"]');
    expect(popover).not.toBeNull();
    expect(popover?.textContent).toContain("Mobile QA");
    expect(popover?.textContent).toContain("Motion audit");
    // Yesterday & earlier start collapsed by default
    expect(popover?.textContent).not.toContain("Yesterday cover");

    // Clicking Stop does not open the detail dialog
    const stopBtn = [...(popover?.querySelectorAll("button") ?? [])].find(
      (btn) => btn.textContent === "Stop",
    );
    expect(stopBtn).toBeDefined();
    flushSync(() => stopBtn?.click());
    expect(onStop).toHaveBeenCalledOnce();
    expect(onSelect).not.toHaveBeenCalled();

    // Clicking a row selects it
    const row = [
      ...(popover?.querySelectorAll('[data-testid="subagent-popover-row"] button') ?? []),
    ].find((el) => el.textContent?.includes("Motion audit")) as HTMLElement | undefined;
    expect(row).toBeDefined();
    flushSync(() => row?.click());
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ messageId: "m-today" }));

    root.unmount();
    container.remove();
  });
});
