// @vitest-environment jsdom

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
vi.mock("@designpod/chat-ui/web", () => ({
  ChatMarkdown: ({ children }: { children: string }) => <p>{children}</p>,
}));

import { SubagentCard, SubagentInlineGroup } from "./SubagentCard";

function mountCard(
  block: Parameters<typeof SubagentCard>[0]["block"],
  options?: { onStop?: () => Promise<unknown>; onInspect?: () => void },
) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  flushSync(() =>
    root.render(
      <SubagentCard block={block} onStop={options?.onStop} onInspect={options?.onInspect} />,
    ),
  );
  const get = (id: string) => container.querySelector(`[data-testid="${id}"]`);
  const toggle = () => container.querySelector<HTMLButtonElement>("button[aria-expanded]");
  const click = () => flushSync(() => toggle()?.click());
  return {
    container,
    get,
    toggle,
    click,
    unmount: () => {
      root.unmount();
      container.remove();
    },
  };
}

const finished = {
  kind: "subagent" as const,
  agentId: "agent-1",
  name: "writer",
  task: "A long brief",
  status: "completed" as const,
  result: "A long report",
};

describe("SubagentCard & SubagentInlineGroup", () => {
  it.each([
    ["running", "working"],
    ["completed", "completed"],
    ["failed", "failed"],
  ] as const)("labels %s helpers as a calm muted inline trace", (status, expectedLabel) => {
    const card = mountCard({ ...finished, agentId: `label-${status}`, status });
    expect(card.toggle()?.getAttribute("aria-expanded")).toBe("false");
    expect(card.get("subagent-task")?.textContent).toContain("writer");
    expect(card.get("subagent-task")?.textContent).toContain(expectedLabel);
    expect(card.get("subagent-body")).toBeNull();
    card.unmount();
  });

  it("opens to show the vertical timeline, task, and report, then folds again", async () => {
    const card = mountCard({ ...finished, agentId: "agent-toggle" });
    card.click();
    expect(card.toggle()?.getAttribute("aria-expanded")).toBe("true");
    expect(card.get("subagent-chevron")?.getAttribute("class")).toContain("rotate-180");
    expect(card.container.textContent).toContain("A long brief");
    expect(card.get("subagent-body")?.textContent).toBe("A long report");

    card.click();
    expect(card.toggle()?.getAttribute("aria-expanded")).toBe("false");
    await vi.waitFor(() => expect(card.get("subagent-body")).toBeNull());
    card.unmount();
  });

  it("stays open when the saved message replaces the live card", () => {
    const running = mountCard({
      ...finished,
      agentId: "agent-saved",
      status: "running",
      result: undefined,
      progress: "Reading files",
    });
    running.click();
    running.unmount();

    const saved = mountCard({ ...finished, agentId: "agent-saved" });
    expect(saved.toggle()?.getAttribute("aria-expanded")).toBe("true");
    expect(saved.get("subagent-body")?.textContent).toBe("A long report");
    saved.unmount();
  });

  it("offers Stop while running and Details when onInspect is provided", () => {
    const onStop = vi.fn(async () => ({ ok: true }));
    const onInspect = vi.fn();
    const card = mountCard(
      { ...finished, agentId: "bg-1", status: "running", access: "read_only" },
      { onStop, onInspect },
    );
    card.click();
    expect(card.container.textContent).toContain("Read-only");
    const stopButton = [...card.container.querySelectorAll("button")].find(
      (btn) => btn.textContent === "Stop",
    );
    expect(stopButton).toBeDefined();
    flushSync(() => stopButton?.click());
    expect(onStop).toHaveBeenCalledOnce();
    expect(stopButton?.disabled).toBe(true);

    const detailsButton = [...card.container.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("Details"),
    );
    flushSync(() => detailsButton?.click());
    expect(onInspect).toHaveBeenCalledOnce();
    card.unmount();
  });

  it("shows a stopped helper as stopped, not failed", () => {
    const card = mountCard({ ...finished, agentId: "bg-4", status: "failed", result: "stopped" });
    expect(card.toggle()?.textContent).toContain("stopped");
    expect(card.toggle()?.textContent).not.toContain("failed");
    card.unmount();
  });

  it("groups multiple parallel subagents into a single inline trace line", () => {
    const onInspectA = vi.fn();
    const onInspectB = vi.fn();
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    flushSync(() =>
      root.render(
        <SubagentInlineGroup
          items={[
            {
              messageId: "m-1",
              block: { ...finished, agentId: "p-1", name: "Left art" },
              onInspect: onInspectA,
            },
            {
              messageId: "m-2",
              block: { ...finished, agentId: "p-2", name: "Right art" },
              onInspect: onInspectB,
            },
          ]}
        />,
      ),
    );
    const trigger = container.querySelector<HTMLButtonElement>("button[aria-expanded]");
    expect(trigger?.textContent).toContain("Left art、Right art");
    expect(trigger?.textContent).toContain("completed");
    flushSync(() => trigger?.click());
    const nameButtons = [...container.querySelectorAll("button")].filter(
      (btn) => btn.textContent === "Left art" || btn.textContent === "Right art",
    );
    expect(nameButtons).toHaveLength(2);
    flushSync(() => nameButtons[1]?.click());
    expect(onInspectB).toHaveBeenCalledOnce();
    root.unmount();
    container.remove();
  });
});
