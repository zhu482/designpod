import { describe, expect, it } from "vitest";
import { BUILTIN_AGENT_SKILLS } from "./builtin-skills.prompt.js";

describe("built-in skills", () => {
  it("lists unique built-in skills with concise descriptions and clean DesignPod naming", () => {
    const names = BUILTIN_AGENT_SKILLS.map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain("Interrogate");
    expect(names).toContain("DesignPod Guide");
    expect(names).toContain("DesignPod Web Design");
    expect(names).toContain("DesignPod Slides");
    expect(names).toContain("DesignPod Workflow Creator");
    expect(names).toContain("DesignPod Skill Creator");
    expect(names).toContain("DesignPod Figma");
    expect(names).not.toContain("DesignPod Canvas");
    expect(names).not.toContain("DesignPod Library");
    expect(names).not.toContain("DesignPod Inspiration");
    expect(names).not.toContain("DesignPod Document");
    expect(names).not.toContain("DesignPod Table");
    expect(names).not.toContain("DesignPod Video Edit");
    expect(names).not.toContain("DesignPod Storyboard");
    expect(names).not.toContain("DesignPod Skill Market");
    expect(names).not.toContain("DesignPod Automation & Routines");
    for (const skill of BUILTIN_AGENT_SKILLS) {
      expect(skill.description.trim().length).toBeGreaterThan(10);
      expect(skill.content.trim().length).toBeGreaterThan(50);
    }
  });

  it("aligns built-in skill bodies with the unified 18-tool DesignPod catalog", () => {
    const byName = new Map(BUILTIN_AGENT_SKILLS.map((s) => [s.name, s]));
    expect(byName.get("Interrogate")?.content).toContain(
      "You are a skeptical reviewer, not an editor.",
    );
    expect(byName.get("DesignPod Guide")?.content).toContain("loom_canvas_query");
    expect(byName.get("DesignPod Guide")?.content).toContain("loom_media");
    expect(byName.get("DesignPod Guide")?.content).toContain("loom_library");
    expect(byName.get("DesignPod Guide")?.content).toContain("loom_inspiration");
    expect(byName.get("DesignPod Web Design")?.content).toContain("loom_webpage");
    expect(byName.get("DesignPod Slides")?.content).toContain("update_slide");
    expect(byName.get("DesignPod Design Review")?.content).toContain("loom_canvas_query");
    expect(byName.get("DesignPod Browser")?.content).toContain("loom_browser");
    expect(byName.get("DesignPod Skill Creator")?.content).toContain("loom_skills");
    expect(byName.get("DesignPod Skill Creator")?.content).toContain('action: "install"');
    expect(byName.get("DesignPod Workflow Creator")?.content).toContain("loom_workflow");
    expect(byName.get("DesignPod Workflow Creator")?.content).toContain('action: "capabilities"');
    expect(byName.get("DesignPod Whiteboard")?.content).toContain("loom_whiteboard");
    expect(byName.get("DesignPod Figma")?.content).toContain('loom_canvas(action: "import_figma")');
  });
});
