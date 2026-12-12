import type { ThreadMessage } from "@designpod/contracts";
import { describe, expect, it } from "vitest";
import { buildConversationTurns, buildTimelineNodes } from "./conversation-timeline";

function makeMessage(
  id: string,
  role: "user" | "bot",
  text: string,
  createdAt: string,
): ThreadMessage {
  return {
    id,
    threadId: "thread-1",
    seq: Number.parseInt(id.replace(/\D+/g, ""), 10) || 1,
    role,
    blocks: [{ kind: "text", text }],
    createdAt,
  };
}

const LABELS = { photo: "Photo", attachment: "Attachment", message: "Message" };

describe("conversation-timeline", () => {
  it("groups user prompts with bot replies and ignores ephemeral progress rows", () => {
    const messages: ThreadMessage[] = [
      makeMessage("u1", "user", "生成一个专刊网页", "2026-12-07T10:00:00Z"),
      makeMessage("progress:1", "bot", "thinking...", "2026-12-07T10:00:01Z"),
      makeMessage("b1", "bot", "已经按暖米纸风格生成好专刊网页。", "2026-12-07T10:00:05Z"),
      makeMessage("u2", "user", "把主图换成比格犬", "2026-12-07T10:02:00Z"),
      makeMessage("b2", "bot", "主图已替换完成。", "2026-12-07T10:02:10Z"),
    ];

    const turns = buildConversationTurns(messages, LABELS);
    expect(turns).toHaveLength(2);
    expect(turns[0]).toMatchObject({
      messageId: "u1",
      turnIndex: 1,
      totalTurns: 2,
      prompt: "生成一个专刊网页",
      reply: "已经按暖米纸风格生成好专刊网页。",
    });
    expect(turns[1]).toMatchObject({
      messageId: "u2",
      turnIndex: 2,
      totalTurns: 2,
      prompt: "把主图换成比格犬",
      reply: "主图已替换完成。",
    });
  });

  it("renders all turns as 1:1 nodes below directThreshold", () => {
    const turns = Array.from({ length: 10 }, (_, idx) => ({
      id: `u${idx + 1}`,
      messageId: `u${idx + 1}`,
      turnIndex: idx + 1,
      totalTurns: 10,
      createdAt: new Date(Date.UTC(2026, 11, 7, 10, idx)).toISOString(),
      timestampMs: Date.UTC(2026, 11, 7, 10, idx),
      prompt: `Prompt ${idx + 1}`,
      reply: `Reply ${idx + 1}`,
    }));

    const nodes = buildTimelineNodes(turns);
    expect(nodes).toHaveLength(10);
    expect(nodes.every((n) => n.kind === "turn")).toBe(true);
  });

  it("aggregates earlier turns by time gap and caps total cluster count for long chats", () => {
    const baseMs = Date.UTC(2026, 11, 7, 10, 0);
    // 32 turns: first 10 within 10 mins, next 10 after a 2-hour jump, last 12 recent
    const turns = Array.from({ length: 32 }, (_, idx) => {
      const offsetMs =
        idx < 10
          ? idx * 60_000
          : idx < 20
            ? 2 * 3_600_000 + (idx - 10) * 60_000
            : 5 * 3_600_000 + (idx - 20) * 60_000;
      const ms = baseMs + offsetMs;
      return {
        id: `u${idx + 1}`,
        messageId: `u${idx + 1}`,
        turnIndex: idx + 1,
        totalTurns: 32,
        createdAt: new Date(ms).toISOString(),
        timestampMs: ms,
        prompt: `提问 ${idx + 1}`,
        reply: `回复 ${idx + 1}`,
      };
    });

    const nodes = buildTimelineNodes(turns);
    const clusters = nodes.filter((n) => n.kind === "cluster");
    const recent = nodes.filter((n) => n.kind === "turn");

    expect(clusters).toHaveLength(2);
    expect(clusters[0]?.turns).toHaveLength(10);
    expect(clusters[1]?.turns).toHaveLength(10);
    expect(recent).toHaveLength(12);
    expect(recent[0]?.turn.turnIndex).toBe(21);
    expect(recent.at(-1)?.turn.turnIndex).toBe(32);
  });

  it("strips hidden context blocks and internal tags from user prompts and bot replies", () => {
    const messages: ThreadMessage[] = [
      makeMessage(
        "u1",
        "user",
        [
          "你能看到我们现在的灵感库吗",
          "<<<DESIGNPOD_HIDDEN_CONTEXT>>>",
          "[[DESIGNPOD_TAG:focus|未命名项目 1]]",
          "当前打开的是未命名项目 1",
          "<<<END_LOOM_HIDDEN_CONTEXT>>>",
        ].join("\n"),
        "2026-12-07T10:00:00Z",
      ),
      makeMessage("b1", "bot", "能看到，当前读到灵感广场和来源库。", "2026-12-07T10:00:05Z"),
      makeMessage(
        "u2",
        "user",
        "再查一下未闭合上下文\n<<<DESIGNPOD_HIDDEN_CONTEXT>>>\n[[DESIGNPOD_TAG:scope|全部]]\ninternal prompt detail",
        "2026-12-07T10:01:00Z",
      ),
      makeMessage("b2", "bot", "已查询，结果如下。", "2026-12-07T10:01:05Z"),
      {
        id: "u3",
        threadId: "thread-1",
        seq: 5,
        role: "user",
        blocks: [
          {
            kind: "text",
            text: "<<<DESIGNPOD_HIDDEN_CONTEXT>>>\n[[DESIGNPOD_TAG:focus|图片]]\n<<<END_LOOM_HIDDEN_CONTEXT>>>",
          },
          {
            kind: "image",
            artifactId: "art-1",
            name: "cat.png",
            mimeType: "image/png",
          },
        ],
        createdAt: "2026-12-07T10:02:00Z",
      },
    ];

    const turns = buildConversationTurns(messages, LABELS);
    expect(turns).toHaveLength(3);
    expect(turns[0]?.prompt).toBe("你能看到我们现在的灵感库吗");
    expect(turns[0]?.prompt).not.toContain("DESIGNPOD_HIDDEN_CONTEXT");
    expect(turns[0]?.prompt).not.toContain("DESIGNPOD_TAG");
    expect(turns[1]?.prompt).toBe("再查一下未闭合上下文");
    expect(turns[2]?.prompt).toBe(LABELS.photo);
  });
});
