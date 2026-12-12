import type { MessageBlock, ThreadMessage } from "@opendesignbot/contracts";
import { describe, expect, it } from "vitest";
import { orderAppConnectCards } from "./order-app-connect-cards";

function msg(
  id: string,
  role: "user" | "bot",
  blocks: MessageBlock[],
  extra: Partial<Pick<ThreadMessage, "botId" | "runId" | "seq">> = {},
): ThreadMessage {
  return {
    id,
    threadId: "thread-1",
    seq: extra.seq ?? Number.parseInt(id.replace(/\D/g, "") || "1", 10),
    role,
    botId: extra.botId ?? (role === "bot" ? "bot-1" : undefined),
    runId: extra.runId,
    createdAt: "2026-12-11T08:00:00.000Z",
    blocks,
  };
}

const appConnectBlock = (provider: string): MessageBlock => ({
  kind: "app_connect",
  connectorId: "curated-cli",
  provider,
  name: provider,
  description: `Connect ${provider}`,
  status: "pending",
});

describe("orderAppConnectCards", () => {
  it("moves a single app_connect card below the same-run bot text reply", () => {
    const messages = [
      msg("m1", "user", [{ kind: "text", text: "看看飞书支持不支持" }]),
      msg("m2", "bot", [appConnectBlock("feishu")], { runId: "run-1" }),
      msg("m3", "bot", [{ kind: "text", text: "支持飞书集成。我已在聊天中打开连接卡片。" }], {
        runId: "run-1",
      }),
    ];

    const ordered = orderAppConnectCards(messages);
    expect(ordered.map((m) => m.id)).toEqual(["m1", "m3", "m2"]);
  });

  it("moves multiple app_connect cards below the text reply while keeping relative order", () => {
    const messages = [
      msg("m1", "bot", [appConnectBlock("feishu")], { runId: "run-1" }),
      msg("m2", "bot", [appConnectBlock("dingtalk")], { runId: "run-1" }),
      msg("m3", "bot", [{ kind: "text", text: "已打开飞书和钉钉连接卡片。" }], { runId: "run-1" }),
    ];

    const ordered = orderAppConnectCards(messages);
    expect(ordered.map((m) => m.id)).toEqual(["m3", "m1", "m2"]);
  });

  it("never moves a card across a user turn", () => {
    const messages = [
      msg("m1", "bot", [appConnectBlock("feishu")], { runId: "run-1" }),
      msg("m2", "user", [{ kind: "text", text: "Next message" }]),
      msg("m3", "bot", [{ kind: "text", text: "Reply to next message" }], { runId: "run-2" }),
    ];

    const ordered = orderAppConnectCards(messages);
    expect(ordered).toBe(messages);
  });

  it("never crosses a runId boundary", () => {
    const messages = [
      msg("m1", "bot", [appConnectBlock("feishu")], { runId: "run-1" }),
      msg("m2", "bot", [{ kind: "text", text: "Unrelated later run" }], { runId: "run-2" }),
    ];

    const ordered = orderAppConnectCards(messages);
    expect(ordered).toBe(messages);
  });

  it("places the card below a streaming progress message containing text", () => {
    const messages = [
      msg("m1", "bot", [appConnectBlock("feishu")], { runId: "run-1" }),
      msg("progress:run-1", "bot", [{ kind: "text", text: "支持飞书集成…" }]),
    ];

    const ordered = orderAppConnectCards(messages);
    expect(ordered.map((m) => m.id)).toEqual(["progress:run-1", "m1"]);
  });

  it("keeps original order when the card already follows the text reply", () => {
    const messages = [
      msg("m1", "bot", [{ kind: "text", text: "支持飞书集成。" }], { runId: "run-1" }),
      msg("m2", "bot", [appConnectBlock("feishu")], { runId: "run-1" }),
    ];

    const ordered = orderAppConnectCards(messages);
    expect(ordered).toBe(messages);
  });
});
