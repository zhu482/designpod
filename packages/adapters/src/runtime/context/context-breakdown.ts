import type { ContextBreakdown } from "@designpod/contracts";
import type { ContextBudget } from "./context-selection.js";
import { estimateContextTokens, estimateTextTokens } from "./context-selection.js";

const SUBAGENT_TOOL_NAMES = new Set([
  "spawn_helper",
  "check_helper",
  "stop_helper",
  "message_bot",
  "ask_bot",
  "list_fleet",
  "create_bot",
  "update_bot",
  "archive_bot",
  "delegate_task",
]);

function isMcpToolName(name: string | undefined): boolean {
  if (!name) return false;
  return name.startsWith("mcp__") || name === "mcp_search" || name === "mcp_call";
}

function isSubagentToolName(name: string | undefined): boolean {
  if (!name) return false;
  return SUBAGENT_TOOL_NAMES.has(name);
}

/**
 * Proportionally scales non-negative bucket counts so their integer sum equals `targetTotal`
 * using largest-remainder rounding, avoiding rounding drift against provider-reported totals.
 */
export function scaleBreakdownToTotal(
  raw: ContextBreakdown,
  targetTotal: number,
): ContextBreakdown {
  const keys: Array<keyof ContextBreakdown> = [
    "messages",
    "systemPrompt",
    "builtinTools",
    "skills",
    "rulesAndMemory",
    "subagents",
    "mcpTools",
  ];
  const rawTotal = keys.reduce((sum, key) => sum + raw[key], 0);
  const clampedTarget = Math.max(0, Math.round(targetTotal));
  if (rawTotal <= 0 || clampedTarget <= 0) {
    return {
      messages: 0,
      systemPrompt: 0,
      builtinTools: 0,
      skills: 0,
      rulesAndMemory: 0,
      subagents: 0,
      mcpTools: 0,
    };
  }
  const scaled = keys.map((key) => {
    const exact = (raw[key] * clampedTarget) / rawTotal;
    const floor = Math.floor(exact);
    return { key, floor, remainder: exact - floor };
  });
  let remaining = clampedTarget - scaled.reduce((sum, item) => sum + item.floor, 0);
  const byRemainder = [...scaled].sort((a, b) => b.remainder - a.remainder);
  for (const item of byRemainder) {
    if (remaining <= 0) break;
    item.floor += 1;
    remaining -= 1;
  }
  const result: ContextBreakdown = {
    messages: 0,
    systemPrompt: 0,
    builtinTools: 0,
    skills: 0,
    rulesAndMemory: 0,
    subagents: 0,
    mcpTools: 0,
  };
  for (const item of scaled) {
    result[item.key] = item.floor;
  }
  return result;
}

export function computeContextBreakdown(input: {
  systemPrompt?: string;
  tools?: ReadonlyArray<{ name?: string }>;
  messages: ReadonlyArray<unknown>;
  instructionSegments?: {
    skills?: string;
    rulesAndMemory?: string;
    subagents?: string;
  };
  imageTokens?: ContextBudget["imageTokens"];
  actualPromptTokens?: number | null;
}): ContextBreakdown {
  const messages =
    input.messages.length > 0 ? estimateContextTokens(input.messages, input.imageTokens) : 0;

  const mcpToolsList: Array<{ name?: string }> = [];
  const subagentToolsList: Array<{ name?: string }> = [];
  const builtinToolsList: Array<{ name?: string }> = [];
  for (const tool of input.tools ?? []) {
    if (isMcpToolName(tool.name)) {
      mcpToolsList.push(tool);
    } else if (isSubagentToolName(tool.name)) {
      subagentToolsList.push(tool);
    } else {
      builtinToolsList.push(tool);
    }
  }

  const mcpTools = mcpToolsList.length > 0 ? estimateContextTokens(mcpToolsList) : 0;
  const subagentTools = subagentToolsList.length > 0 ? estimateContextTokens(subagentToolsList) : 0;
  const builtinTools = builtinToolsList.length > 0 ? estimateContextTokens(builtinToolsList) : 0;

  const systemTotal = input.systemPrompt?.trim() ? estimateTextTokens(input.systemPrompt) : 0;
  const rawSkills = input.instructionSegments?.skills?.trim()
    ? estimateTextTokens(input.instructionSegments.skills)
    : 0;
  const rawRulesAndMemory = input.instructionSegments?.rulesAndMemory?.trim()
    ? estimateTextTokens(input.instructionSegments.rulesAndMemory)
    : 0;
  const rawSubagentsInstr = input.instructionSegments?.subagents?.trim()
    ? estimateTextTokens(input.instructionSegments.subagents)
    : 0;

  const segSum = rawSkills + rawRulesAndMemory + rawSubagentsInstr;
  let skills = rawSkills;
  let rulesAndMemory = rawRulesAndMemory;
  let subagentsInstr = rawSubagentsInstr;
  let systemPrompt = 0;

  if (systemTotal <= 0) {
    skills = 0;
    rulesAndMemory = 0;
    subagentsInstr = 0;
    systemPrompt = 0;
  } else if (segSum <= systemTotal) {
    systemPrompt = systemTotal - segSum;
  } else {
    const scale = systemTotal / segSum;
    skills = Math.floor(rawSkills * scale);
    rulesAndMemory = Math.floor(rawRulesAndMemory * scale);
    subagentsInstr = Math.max(0, systemTotal - skills - rulesAndMemory);
    systemPrompt = 0;
  }

  const raw: ContextBreakdown = {
    messages,
    systemPrompt,
    builtinTools,
    skills,
    rulesAndMemory,
    subagents: subagentsInstr + subagentTools,
    mcpTools,
  };

  if (
    input.actualPromptTokens !== undefined &&
    input.actualPromptTokens !== null &&
    Number.isFinite(input.actualPromptTokens) &&
    input.actualPromptTokens > 0
  ) {
    return scaleBreakdownToTotal(raw, input.actualPromptTokens);
  }
  return raw;
}
