import { describe, expect, it, vi } from "vitest";
import { loadThreadSubagentDetail } from "./thread-subagent-detail.js";

describe("loadThreadSubagentDetail", () => {
  it("loads step timeline, steer directives, and final reply from helper runs", async () => {
    const prisma = {
      message: {
        findFirst: vi.fn(async () => ({
          id: "msg-sub-1",
          blocks: [
            {
              kind: "subagent",
              agentId: "agent-1",
              name: "Motion audit",
              task: "Audit hero spring curves",
              status: "completed",
              result: "Verified 60fps spring timing",
              access: "read_only",
              waitFor: "all",
            },
          ],
          createdAt: new Date("2026-12-24T08:00:00.000Z"),
        })),
        findMany: vi.fn(async () => [
          {
            id: "hm-1",
            runId: "run-1",
            role: "user",
            blocks: [
              {
                kind: "text",
                text: "Mid-run update from the parent bot: Focus on mobile viewport too",
              },
            ],
            createdAt: new Date("2026-12-24T08:00:03.000Z"),
          },
          {
            id: "hm-2",
            runId: "run-1",
            role: "bot",
            blocks: [
              {
                kind: "steps",
                steps: [
                  {
                    label: "Read Hero.tsx",
                    count: 1,
                    category: "file",
                    source: "workspace",
                    note: "Checked hero spring parameters",
                    outcomes: { succeeded: 1 },
                  },
                ],
              },
              { kind: "text", text: "Verified 60fps spring timing on desktop and mobile." },
            ],
            createdAt: new Date("2026-12-24T08:00:09.000Z"),
          },
        ]),
      },
      run: {
        findMany: vi.fn(async () => [
          {
            id: "run-1",
            threadId: "thread-helper",
            status: "completed",
            startedAt: new Date("2026-12-24T08:00:01.000Z"),
            completedAt: new Date("2026-12-24T08:00:09.000Z"),
            error: null,
          },
        ]),
      },
    };

    const detail = await loadThreadSubagentDetail(
      prisma as never,
      { spaceId: "space-1", userId: "user-1", role: "member" } as never,
      { kind: "bot", threadId: "thread-parent", botId: "bot-1" } as never,
      "msg-sub-1",
    );

    expect(detail.agentId).toBe("agent-1");
    expect(detail.name).toBe("Motion audit");
    expect(detail.access).toBe("read_only");
    expect(detail.waitFor).toBe("all");
    expect(detail.runs).toHaveLength(1);
    expect(detail.runs[0]?.steps).toHaveLength(1);
    expect(detail.runs[0]?.steps[0]?.label).toBe("Read Hero.tsx");
    expect(detail.runs[0]?.steps[0]?.status).toBe("succeeded");
    expect(detail.runs[0]?.steerMessages).toHaveLength(1);
    expect(detail.runs[0]?.steerMessages[0]?.text).toBe("Focus on mobile viewport too");
    expect(detail.runs[0]?.replyText).toBe("Verified 60fps spring timing on desktop and mobile.");
  });
});
