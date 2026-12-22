import { describe, expect, it } from "vitest";
import { lintAndNormalizeWorkflowGraph } from "./graph-linter.js";
import { normalizeAndValidateGraph } from "./graph-ops.js";
import {
  GOLDEN_WORKFLOW_BLUEPRINTS,
  getWorkflowBlueprintById,
  getWorkflowPatternsCatalog,
  searchWorkflowBlueprints,
} from "./workflow-blueprints.js";

describe("Unified Two-Layer Workflow Patterns & Universal SOP Blueprints", () => {
  it("exposes 5 orthogonal composition patterns and decision rules", () => {
    const catalog = getWorkflowPatternsCatalog();
    expect(catalog.patterns).toHaveLength(5);
    expect(new Set(catalog.patterns.map((p) => p.id)).size).toBe(5);
    expect(catalog.decisionMatrix.length).toBeGreaterThanOrEqual(5);
  });

  it("contains 7 unique universal master SOPs that all pass graph normalization and static linting with zero errors and zero warnings", () => {
    expect(GOLDEN_WORKFLOW_BLUEPRINTS).toHaveLength(7);
    const ids = new Set(GOLDEN_WORKFLOW_BLUEPRINTS.map((bp) => bp.id));
    expect(ids.size).toBe(7);

    const patternIds = new Set(getWorkflowPatternsCatalog().patterns.map((p) => p.id));

    for (const bp of GOLDEN_WORKFLOW_BLUEPRINTS) {
      expect(bp.patternsUsed.length).toBeGreaterThanOrEqual(2);
      for (const pid of bp.patternsUsed) {
        expect(patternIds.has(pid), `unknown pattern ${pid} in ${bp.id}`).toBe(true);
      }
      expect(bp.nodeContracts.length).toBeGreaterThanOrEqual(2);
      expect(bp.adaptationGuide.coreNodeIds.length).toBeGreaterThanOrEqual(3);
      expect(bp.adaptationGuide.optionalNodeRules.length).toBeGreaterThanOrEqual(2);
      expect(bp.adaptationGuide.parameterSlots.length).toBeGreaterThanOrEqual(2);

      const normalized = normalizeAndValidateGraph(bp.nodes, bp.edges, true);
      expect("error" in normalized, `blueprint ${bp.id} normalization failed`).toBe(false);
      if ("error" in normalized) continue;
      expect(normalized.warnings, `blueprint ${bp.id} graph warnings`).toEqual([]);

      const linted = lintAndNormalizeWorkflowGraph(normalized.nodes, normalized.edges);
      expect(linted.errors, `blueprint ${bp.id} lint errors`).toEqual([]);
      expect(linted.warnings, `blueprint ${bp.id} lint warnings`).toEqual([]);
      expect(linted.autoFixes, `blueprint ${bp.id} unexpected autoFixes`).toEqual([]);
    }
  });

  it("ranks the matching universal SOP first across all 7 real user intent domains", () => {
    expect(searchWorkflowBlueprints("帮我做一个公众号自动排版配图工作流")[0]?.id).toBe(
      "sop-content-multichannel",
    );
    expect(searchWorkflowBlueprints("小红书 3:4 干货组图")[0]?.id).toBe("sop-content-multichannel");
    expect(searchWorkflowBlueprints("新品发布官网落地页和宣传提案")[0]?.id).toBe(
      "sop-brand-landing-suite",
    );
    expect(searchWorkflowBlueprints("商业汇报 PPT 和演讲口播稿")[0]?.id).toBe("sop-executive-deck");
    expect(searchWorkflowBlueprints("竞品官网网页拆解调研")[0]?.id).toBe("sop-competitor-research");
    expect(searchWorkflowBlueprints("品牌宣传片短片分镜和成片视频")[0]?.id).toBe(
      "sop-video-production",
    );
    expect(searchWorkflowBlueprints("电商大促多规格海报主图批量生产")[0]?.id).toBe(
      "sop-marketing-visual-batch",
    );
    expect(searchWorkflowBlueprints("每天定时监控巡检日报降噪推送")[0]?.id).toBe(
      "sop-scheduled-intel-monitor",
    );
    expect(getWorkflowBlueprintById("sop-executive-deck")?.nodes.length).toBe(8);
  });
});
