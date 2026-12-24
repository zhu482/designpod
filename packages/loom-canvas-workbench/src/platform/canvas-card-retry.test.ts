import { beforeEach, describe, expect, it, vi } from "vitest";
import { setAgentTaskSubmitter } from "./agent-bridge";
import { resolveSavedCardPrompt, retryCanvasCardViaAgent } from "./canvas-card-retry";

describe("resolveSavedCardPrompt", () => {
  it("falls back to textInstruction when chat-spawned page cards have empty text", () => {
    expect(
      resolveSavedCardPrompt({
        draft: "",
        text: "",
        textInstruction: "制作一份 10 页微软 50 年演讲型 PPT",
        title: "微软 50 年：从桌面代码到云与 AI",
      }),
    ).toBe("制作一份 10 页微软 50 年演讲型 PPT");
  });

  it("prefers draft over text, textInstruction, generationPrompt, and title", () => {
    expect(
      resolveSavedCardPrompt({
        draft: "  改为深色极简风  ",
        text: "old text",
        textInstruction: "old instruction",
        generationPrompt: "gen prompt",
        title: "Title",
      }),
    ).toBe("改为深色极简风");
  });

  it("uses generationPrompt across page reloads when input was cleared", () => {
    expect(
      resolveSavedCardPrompt({
        draft: "",
        lastSubmitted: "",
        textInstruction: "",
        generationPrompt: "写一份 Q4 产品复盘提纲",
        title: "Q4 产品复盘",
      }),
    ).toBe("写一份 Q4 产品复盘提纲");
  });

  it("falls back to a meaningful title but ignores generic placeholder titles", () => {
    expect(
      resolveSavedCardPrompt({
        draft: "",
        text: "",
        textInstruction: "",
        title: "微软 50 年：从桌面代码到云与 AI",
      }),
    ).toBe("微软 50 年：从桌面代码到云与 AI");

    expect(
      resolveSavedCardPrompt({
        draft: "",
        text: "",
        textInstruction: "",
        title: "演示文稿",
      }),
    ).toBe("");
  });
});

describe("retryCanvasCardViaAgent", () => {
  beforeEach(() => {
    setAgentTaskSubmitter(null);
  });

  it("transitions the card into running state and dispatches regeneration with node id and original intent", async () => {
    const submitter = vi.fn().mockResolvedValue(undefined);
    setAgentTaskSubmitter(submitter);
    const patches: Array<{ generation: { status: string; prompt?: string; error?: string } }> = [];

    await retryCanvasCardViaAgent({
      nodeId: "basic-table-123",
      kindLabel: "表格",
      title: "竞品定价对比表",
      savedPrompt: "整理 5 家竞品的免费版与企业版价格",
      isZh: true,
      onPatch: (patch) => patches.push(patch),
    });

    expect(patches).toHaveLength(1);
    expect(patches[0]?.generation.status).toBe("running");
    expect(patches[0]?.generation.prompt).toBe("整理 5 家竞品的免费版与企业版价格");
    expect(submitter).toHaveBeenCalledTimes(1);
    const [prompt, display] = submitter.mock.calls[0] ?? [];
    expect(prompt).toContain("node_id: basic-table-123");
    expect(prompt).toContain("整理 5 家竞品的免费版与企业版价格");
    expect(display).toMatchObject({
      kind: "instruction-card",
      title: "竞品定价对比表",
    });
  });

  it("restores failed state with error message when agent submission rejects", async () => {
    setAgentTaskSubmitter(vi.fn().mockRejectedValue(new Error("chat offline")));
    const patches: Array<{ generation: { status: string; error?: string } }> = [];

    await retryCanvasCardViaAgent({
      nodeId: "basic-chart-9",
      kindLabel: "chart",
      title: "Revenue Trend",
      savedPrompt: "Plot 2024 monthly revenue",
      isZh: false,
      onPatch: (patch) => patches.push(patch),
    });

    expect(patches).toHaveLength(2);
    expect(patches[0]?.generation.status).toBe("running");
    expect(patches[1]?.generation.status).toBe("failed");
    expect(patches[1]?.generation.error).toBe("chat offline");
  });
});
