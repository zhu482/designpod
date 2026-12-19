import { describe, expect, it } from "vitest";
import { computeContextBreakdown, scaleBreakdownToTotal } from "./context-breakdown.js";

describe("context-breakdown", () => {
  it("splits messages, system sections, builtin tools, subagents, and mcp tools", () => {
    const breakdown = computeContextBreakdown({
      systemPrompt:
        "Core system instructions here.\n\nSkill catalog: design-skill\n\nWorkspace personality and rules.\n\nBot directory: HelperBot",
      instructionSegments: {
        skills: "Skill catalog: design-skill",
        rulesAndMemory: "Workspace personality and rules.",
        subagents: "Bot directory: HelperBot",
      },
      tools: [
        { name: "read_file" },
        { name: "write_file" },
        { name: "spawn_helper" },
        { name: "mcp__figma__get_file" },
      ],
      messages: [
        { role: "user", content: "Design a landing page for an espresso bar." },
        { role: "assistant", content: "I will create a clean minimal hero layout." },
      ],
    });

    expect(breakdown.messages).toBeGreaterThan(0);
    expect(breakdown.systemPrompt).toBeGreaterThan(0);
    expect(breakdown.builtinTools).toBeGreaterThan(0);
    expect(breakdown.skills).toBeGreaterThan(0);
    expect(breakdown.rulesAndMemory).toBeGreaterThan(0);
    expect(breakdown.subagents).toBeGreaterThan(0);
    expect(breakdown.mcpTools).toBeGreaterThan(0);
  });

  it("scales breakdown buckets cleanly to match provider-reported prompt tokens", () => {
    const scaled = scaleBreakdownToTotal(
      {
        messages: 500,
        systemPrompt: 100,
        builtinTools: 200,
        skills: 50,
        rulesAndMemory: 100,
        subagents: 25,
        mcpTools: 25,
      },
      1147,
    );
    const total = Object.values(scaled).reduce((sum, value) => sum + value, 0);
    expect(total).toBe(1147);
    expect(scaled.messages).toBeGreaterThan(scaled.builtinTools);
  });
});
