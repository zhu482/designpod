import type { PrismaClient } from "@designpod/db";
import { describe, expect, it, vi } from "vitest";
import { loadChatTraceForDistillation } from "./chat-trace.js";

vi.mock("@designpod/db", () => ({
  runAsSystem: vi.fn(async (_reason: string, fn: () => Promise<unknown>) => fn()),
  storedMessageBlocks: vi.fn((msg: { blocks: unknown }) =>
    Array.isArray(msg.blocks) ? msg.blocks : [],
  ),
}));

describe("loadChatTraceForDistillation", () => {
  it("rejects threads outside the caller spaceId", async () => {
    const mockPrisma = {
      thread: { findFirst: vi.fn(async () => null) },
      message: { findMany: vi.fn(async () => []) },
    };

    const res = await loadChatTraceForDistillation(mockPrisma as unknown as PrismaClient, {
      spaceId: "space-a",
      threadId: "thread-other-space",
    });
    expect(res).toEqual({ found: false, messages: [] });
    expect(mockPrisma.message.findMany).not.toHaveBeenCalled();
  });

  it("extracts chronological text, ask options, and toolHistory while skipping delivery wrappers", async () => {
    const mockPrisma = {
      thread: { findFirst: vi.fn(async () => ({ id: "th-1" })) },
      message: {
        // Returned in seq desc order (as queried), reversed into chronological order
        findMany: vi.fn(async () => [
          {
            id: "m3",
            role: "bot",
            blocks: [
              { kind: "text", text: "图片已生成，请确认" },
              {
                kind: "ask",
                text: "是否采用这张主图？",
                actions: [{ label: "采用" }, { label: "重画" }],
              },
            ],
            toolHistory: JSON.stringify({
              steps: [
                {
                  tool: "loom_media",
                  calls: [
                    {
                      arguments: JSON.stringify({
                        action: "generate",
                        kind: "image",
                        title: "主图",
                      }),
                      result: JSON.stringify({ ok: true }),
                    },
                    {
                      arguments: JSON.stringify({
                        action: "generate",
                        kind: "image",
                        title: "失败图",
                      }),
                      result: JSON.stringify({ ok: false, error: "timeout" }),
                    },
                  ],
                },
              ],
            }),
          },
          {
            id: "m2",
            role: "user",
            blocks: [{ kind: "delivery" }, { kind: "text", text: "INTERNAL SYSTEM PROMPT" }],
            toolHistory: null,
          },
          {
            id: "m1",
            role: "user",
            blocks: [{ kind: "text", text: "给我画一张极简咖啡杯海报" }],
            toolHistory: null,
          },
        ]),
      },
    };

    const res = await loadChatTraceForDistillation(mockPrisma as unknown as PrismaClient, {
      spaceId: "space-1",
      threadId: "th-1",
    });
    expect(res.found).toBe(true);
    expect(res.messages).toHaveLength(2);
    expect(res.messages[0]).toMatchObject({
      id: "m1",
      role: "user",
      text: "给我画一张极简咖啡杯海报",
    });
    expect(res.messages[1]).toMatchObject({
      id: "m3",
      role: "bot",
      askQuestion: "是否采用这张主图？",
      askOptions: ["采用", "重画"],
    });
    expect(res.messages[1]?.toolCalls).toHaveLength(2);
    expect(res.messages[1]?.toolCalls?.[0]?.failed).toBeUndefined();
    expect(res.messages[1]?.toolCalls?.[1]?.failed).toBe(true);
  });
});
