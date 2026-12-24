// @vitest-environment jsdom

import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

const subagentDetailMock = vi.fn();
const mockSpaceRpc = {
  threads: {
    subagentDetail: subagentDetailMock,
  },
};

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
vi.mock("../../../lib/query/space-rpc", () => ({
  useSpaceRpc: () => mockSpaceRpc,
}));

import { SubagentDetailDialog } from "./SubagentDetailDialog";
import type { ThreadSubagentEntry } from "./subagent-utils";

const sampleEntry: ThreadSubagentEntry = {
  messageId: "msg-sub-1",
  botId: "bot-1",
  createdAt: "2026-12-24T16:28:00",
  block: {
    kind: "subagent",
    agentId: "agent-1",
    name: "Motion audit",
    task: "Inspect hero spring curves",
    status: "completed",
    result: "Verified 60fps transitions",
    access: "read_only",
    waitFor: "all",
  },
  running: false,
  stopped: false,
  failed: false,
  summary: "Verified 60fps transitions",
  timeLabel: "16:28",
  bucket: "today",
};

describe("SubagentDetailDialog", () => {
  it("loads step timeline via RPC and switches right-pane detail when clicking steps", async () => {
    subagentDetailMock.mockResolvedValueOnce({
      messageId: "msg-sub-1",
      agentId: "agent-1",
      name: "Motion audit",
      task: "Inspect hero spring curves",
      status: "completed",
      access: "read_only",
      waitFor: "all",
      result: "Verified 60fps transitions",
      createdAt: "2026-12-24T08:28:00.000Z",
      runs: [
        {
          runId: "run-1",
          status: "completed",
          startedAt: "2026-12-24T08:28:01.000Z",
          completedAt: "2026-12-24T08:28:09.000Z",
          steerMessages: [],
          steps: [
            {
              id: "run-1:step:0",
              label: "Read Hero.tsx",
              category: "file",
              source: "workspace",
              note: "Checked spring stiffness and damping values",
              status: "succeeded",
            },
          ],
          replyText: "All hero animations hold 60fps.",
        },
      ],
    });

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    flushSync(() =>
      root.render(
        <SubagentDetailDialog entry={sampleEntry} target={{ botId: "bot-1" }} onClose={vi.fn()} />,
      ),
    );

    await vi.waitFor(() => {
      const dialog = document.querySelector('[data-testid="subagent-detail-dialog"]');
      expect(dialog?.textContent).toContain("Read Hero.tsx");
      expect(dialog?.textContent).toContain("All hero animations hold 60fps.");
    });

    const dialog = document.querySelector('[data-testid="subagent-detail-dialog"]');
    expect(dialog?.textContent).toContain("Completed");
    expect(dialog?.textContent).toContain("Read-only");
    expect(dialog?.textContent).toContain("Delegated to subagent");

    const stepButton = [...(dialog?.querySelectorAll("button") ?? [])].find((btn) =>
      btn.textContent?.includes("Read Hero.tsx"),
    );
    expect(stepButton).toBeDefined();
    flushSync(() => stepButton?.click());

    expect(dialog?.textContent).toContain("Checked spring stiffness and damping values");
    expect(dialog?.textContent).toContain("workspace");

    root.unmount();
    container.remove();
  });
});
