import { describe, expect, it } from "vitest";
import {
  buildWorkflowNodeCatalogForAi,
  normalizeWorkflowScheduleFreq,
  WORKFLOW_LEGACY_NODE_KINDS,
  WORKFLOW_NODE_SPECS,
  WORKFLOW_PUBLIC_NODE_KINDS,
} from "./workflow-node-specs.js";

describe("workflow-node-specs", () => {
  it("exposes exactly the 10 public node kinds and omits legacy/internal kinds from the AI catalog", () => {
    const catalog = buildWorkflowNodeCatalogForAi();
    const kinds = catalog.map((entry) => entry.kind);
    expect(kinds).toEqual([...WORKFLOW_PUBLIC_NODE_KINDS]);
    for (const legacy of WORKFLOW_LEGACY_NODE_KINDS) {
      expect(kinds).not.toContain(legacy);
    }
  });

  it("includes every key artifact, browser, llm, and approval field in the single-source spec", () => {
    const fieldNames = (kind: keyof typeof WORKFLOW_NODE_SPECS) =>
      new Set(WORKFLOW_NODE_SPECS[kind].fields.map((f) => f.name));

    expect(fieldNames("artifact")).toEqual(
      new Set([
        "kind",
        "title",
        "prompt",
        "countMode",
        "count",
        "maxCount",
        "referenceStrategy",
        "designSystemId",
        "deliverToCanvas",
        "detailLevel",
        "slideCount",
        "model",
        "aspect",
        "resolution",
        "background",
        "length",
      ]),
    );
    expect(fieldNames("browser")).toEqual(new Set(["action", "url", "instruction"]));
    expect(fieldNames("llm").has("reasoning")).toBe(true);
    expect(fieldNames("approval").has("allowedTypes")).toBe(true);
    expect(fieldNames("approval").has("allowOther")).toBe(true);
  });

  it("normalizes both English and Chinese schedule frequency aliases", () => {
    expect(normalizeWorkflowScheduleFreq("每天")).toBe("daily");
    expect(normalizeWorkflowScheduleFreq("每周")).toBe("weekly");
    expect(normalizeWorkflowScheduleFreq("MONTHLY")).toBe("monthly");
    expect(normalizeWorkflowScheduleFreq("每小时")).toBe("hourly");
    expect(normalizeWorkflowScheduleFreq("仅一次")).toBe("once");
    expect(normalizeWorkflowScheduleFreq("cron")).toBe("cron");
    expect(normalizeWorkflowScheduleFreq("every-blue-moon")).toBeUndefined();
  });
});
