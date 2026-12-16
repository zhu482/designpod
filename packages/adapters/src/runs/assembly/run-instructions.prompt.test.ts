import { describe, expect, it } from "vitest";
import {
  connectedPluginsInstruction,
  DESIGNPOD_PLATFORM_INSTRUCTION,
  DESIGNPOD_STUDIO_SYSTEM_PROMPT,
  taughtSkillsInstruction,
  userTurnInstructions,
} from "./run-instructions.prompt.js";

describe("connectedPluginsInstruction", () => {
  it("names each connected plugin and points at its own tools", () => {
    expect(
      connectedPluginsInstruction([
        { displayName: "Mail", connectorId: "apps", provider: "mail" },
        { displayName: "Code", connectorId: "apps", provider: "code" },
      ]),
    ).toBe(
      "Connected plugins: Mail (apps:mail), Code (apps:code). Find and run their actions with each plugin's own tools; a connector search only covers the sources it lists. Prefer those plugin tools over the computer browser or web search when reading app data (repos, releases, mail, calendar, and similar).",
    );
  });

  it("says so when nothing is connected", () => {
    expect(connectedPluginsInstruction([])).toBe("No plugins are connected yet.");
  });
});

describe("taughtSkillsInstruction", () => {
  it("lists each taught skill with when to use it", () => {
    expect(
      taughtSkillsInstruction([
        { name: "File expenses", whenToUse: "When a receipt arrives" },
        { name: "Book travel", whenToUse: "Book a trip" },
      ]),
    ).toBe(
      "Saved taught skills:\n- File expenses: When a receipt arrives\n- Book travel: Book a trip\nWhen the user asks to run a taught skill by name, follow that skill's playbook exactly. The full playbook is included in the user task when they invoke it.",
    );
  });

  it("adds nothing when no skill was taught", () => {
    expect(taughtSkillsInstruction([])).toBeUndefined();
  });
});

describe("DESIGNPOD_STUDIO_SYSTEM_PROMPT", () => {
  it("aliases DESIGNPOD_PLATFORM_INSTRUCTION to the unified Loom Studio charter", () => {
    expect(DESIGNPOD_PLATFORM_INSTRUCTION).toBe(DESIGNPOD_STUDIO_SYSTEM_PROMPT);
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("<precedence_and_persona>");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("<designer_dna_and_voice>");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("Designer's thinking order");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("User-experience (UX) lens first");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("Have taste and spine");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("Confirm once before destructive deletes");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("never dump raw error JSON/stack traces");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("Keep it short, plain, and human");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain(
      "never use `save_page` for Loom Canvas deliverables",
    );
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).not.toContain(
      "pass 1–3 bespoke new photos inline via `images`",
    );
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("botInstructions");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("Enhance vague briefs before generating");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("platform & page type");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("concise, faithful brief");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("[Cinematography/Camera Move]");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("Vocalize your visual direction");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("Never echo internal XML markers");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("DESIGN.md");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_webpage");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_slides");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_library");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("loom_inspiration");
    expect(DESIGNPOD_STUDIO_SYSTEM_PROMPT).toContain("pending: true");
  });

  it("places DESIGNPOD_STUDIO_SYSTEM_PROMPT first in userTurnInstructions without duplicating Loom routing blocks", () => {
    const blocks = userTurnInstructions({
      botInstructions: "Custom persona",
      groupContext: undefined,
      messagingContext: undefined,
      redactedMemoryContext: undefined,
      redactedScratchpadContext: undefined,
      hasHistoricalContext: false,
      computerInstruction: "You have a sandbox.",
      pageBrowserAllowed: false,
      workspaceInstruction: "Workspace root.",
      agentEnvironmentInstruction: undefined,
      botDirectory: undefined,
      pluginLine: undefined,
      agentSkillsLine: undefined,
      taughtSkillsLine: undefined,
      replyGuidance: "Be concise.",
    }).filter((entry): entry is string => Boolean(entry));

    expect(blocks[0]).toBe(DESIGNPOD_STUDIO_SYSTEM_PROMPT);
    expect(blocks[1]).toBe("Custom persona");
    expect(blocks.filter((entry) => entry.includes("<loom-canvas-map>"))).toHaveLength(1);
    expect(blocks.filter((entry) => entry.includes("loom_library"))).toHaveLength(1);
  });

  it("omits residual sandbox tool guidance when sandbox tools are disabled and computerInstruction is empty", () => {
    const blocks = userTurnInstructions({
      botInstructions: "Custom persona",
      groupContext: undefined,
      messagingContext: undefined,
      redactedMemoryContext: undefined,
      redactedScratchpadContext: undefined,
      hasHistoricalContext: false,
      computerInstruction: "",
      pageBrowserAllowed: false,
      workspaceInstruction: "",
      agentEnvironmentInstruction: undefined,
      botDirectory: undefined,
      pluginLine: undefined,
      agentSkillsLine: undefined,
      taughtSkillsLine: undefined,
      replyGuidance: "Be concise.",
      disabledBuiltinTools: new Set([
        "shell",
        "list_files",
        "read_file",
        "write_file",
        "render_plot",
        "attach_file",
        "request_takeover",
        "browser_act",
      ]),
    }).filter((entry): entry is string => Boolean(entry));
    const joined = blocks.join("\n");
    expect(joined).not.toContain("render_plot");
    expect(joined).not.toContain("attach_file");
    expect(joined).not.toContain("request_takeover");
    expect(joined).not.toContain("browser_act");
    expect(joined).not.toContain("shell commands");
  });
});
