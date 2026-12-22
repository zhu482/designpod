import type {
  LoomWorkflowEdge,
  LoomWorkflowNode,
} from "@designpod/canvas-contracts/workflow-graph";

export interface WorkflowNodeDataContract {
  readonly nodeId: string;
  readonly produces: string;
  readonly consumes?: string | undefined;
}

export interface WorkflowBlueprintAdaptationGuide {
  readonly coreNodeIds: readonly string[];
  readonly optionalNodeRules: readonly string[];
  readonly parameterSlots: readonly string[];
}

export interface WorkflowBlueprint {
  readonly id: string;
  readonly name: string;
  readonly category: "content" | "brand" | "deck" | "research" | "video" | "marketing" | "ops";
  readonly tags: readonly string[];
  readonly whenToUse: string;
  readonly patternsUsed: readonly string[];
  readonly dataContractSummary: string;
  readonly nodeContracts: readonly WorkflowNodeDataContract[];
  readonly adaptationGuide: WorkflowBlueprintAdaptationGuide;
  readonly nodes: readonly LoomWorkflowNode[];
  readonly edges: readonly LoomWorkflowEdge[];
}
