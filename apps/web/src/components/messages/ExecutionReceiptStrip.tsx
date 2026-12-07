import { t as coreT } from "@lingui/core/macro";
import type { MessageBlock } from "@opendesignbot/contracts";
import { cn } from "@opendesignbot/ui-web";
import { ChatEntityPill, type ChatEntityKind, type ChatEntityPillState } from "./ChatEntityPill";

export interface ExecutionReceiptItem {
  key: string;
  kind: ChatEntityKind;
  label: string;
  state: ChatEntityPillState;
  actionIcon?: "check" | "locate" | "arrow" | "side";
}

type StepsBlock = Extract<MessageBlock, { kind: "steps" }>;

/**
 * Derives user-verifiable execution receipts (activated skills, invoked MCP connectors,
 * triggered workflows) from a message's `steps` blocks. Never fabricates receipts from guesswork.
 */
export function deriveExecutionReceipts(
  blocks: readonly MessageBlock[],
  live = false,
): ExecutionReceiptItem[] {
  const items: ExecutionReceiptItem[] = [];
  const seenSkills = new Map<string, number>();
  const mcpAgg = new Map<string, { name: string; count: number; failed: number; succeeded: number }>();
  const seenWorkflows = new Set<string>();
  const seenLoomMilestones = new Set<string>();

  for (const block of blocks) {
    if (block.kind !== "steps") continue;
    const stepsBlock: StepsBlock = block;

    for (const rawName of stepsBlock.activatedSkills ?? []) {
      const name = rawName.trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (seenSkills.has(key)) continue;
      seenSkills.set(key, items.length);
      items.push({
        key: `skill:${key}`,
        kind: "skill",
        label: live ? coreT`Using skill · ${name}` : coreT`Skill enabled · ${name}`,
        state: live ? "running" : "default",
        actionIcon: "check",
      });
    }

    for (const step of stepsBlock.steps) {
      const failed = step.outcomes?.failed ?? 0;
      const succeeded = step.outcomes?.succeeded ?? 0;
      const allFailed = failed > 0 && succeeded === 0;

      const labelLower = step.label.toLowerCase();
      if (!allFailed) {
        const pushMilestone = (
          key: string,
          kind: ChatEntityKind,
          label: string,
          actionIcon: ExecutionReceiptItem["actionIcon"] = "check",
        ) => {
          if (seenLoomMilestones.has(key)) return;
          seenLoomMilestones.add(key);
          items.push({
            key,
            kind,
            label,
            state: live ? "running" : "default",
            actionIcon,
          });
        };
        if (step.label.includes("设计规范") || labelLower.includes("design system")) {
          pushMilestone("loom:design-system", "canvas", coreT`Applied design system`);
        }
        if (step.label.includes("导出交付产物") || labelLower.includes("export artifact")) {
          pushMilestone("loom:export", "file", coreT`Exported deliverables`, "arrow");
        }
        if (labelLower.includes("导入 figma") || labelLower.includes("import figma")) {
          pushMilestone("loom:figma", "canvas", coreT`Imported Figma design`);
        }
        if (step.label.includes("消息渠道 · 推送") || labelLower.includes("push notification")) {
          pushMilestone("loom:notify", "workflow", coreT`Sent external notification`, "arrow");
        }
      }

      if (step.category === "skill" && step.source) {
        const name = step.source.trim();
        if (!name) continue;
        const key = name.toLowerCase();
        const existingIdx = seenSkills.get(key);
        if (existingIdx !== undefined) {
          if (allFailed) {
            items[existingIdx] = {
              key: `skill:${key}`,
              kind: "skill",
              label: coreT`Skill failed to load · ${name}`,
              state: "error",
            };
          }
        } else {
          seenSkills.set(key, items.length);
          items.push({
            key: `skill:${key}`,
            kind: "skill",
            label: allFailed
              ? coreT`Skill failed to load · ${name}`
              : live
                ? coreT`Loading skill · ${name}`
                : coreT`Skill enabled · ${name}`,
            state: allFailed ? "error" : live ? "running" : "default",
            actionIcon: "check",
          });
        }
        continue;
      }

      if (step.category === "mcp" && step.source) {
        const name = step.source.trim();
        if (!name) continue;
        const key = name.toLowerCase();
        const prev = mcpAgg.get(key) ?? { name, count: 0, failed: 0, succeeded: 0 };
        prev.count += step.count;
        prev.failed += failed;
        prev.succeeded += succeeded;
        mcpAgg.set(key, prev);
        continue;
      }

      if (step.category === "workflow" && step.source) {
        const name = step.source.trim();
        if (!name) continue;
        const key = name.toLowerCase();
        if (seenWorkflows.has(key)) continue;
        seenWorkflows.add(key);
        items.push({
          key: `workflow:${key}`,
          kind: "workflow",
          label: allFailed ? coreT`Workflow failed · ${name}` : coreT`Workflow · ${name}`,
          state: allFailed ? "error" : live ? "running" : "default",
          actionIcon: "arrow",
        });
      }
    }
  }

  for (const [key, agg] of mcpAgg) {
    const allFailed = agg.failed > 0 && agg.succeeded === 0;
    const suffix = agg.count > 1 ? ` ×${agg.count}` : "";
    items.push({
      key: `mcp:${key}`,
      kind: "mcp",
      label: allFailed
        ? coreT`MCP failed · ${agg.name}`
        : live
          ? coreT`Calling MCP · ${agg.name}`
          : coreT`Called MCP · ${agg.name}${suffix}`,
      state: allFailed ? "error" : live ? "running" : "default",
      actionIcon: "check",
    });
  }

  return items;
}

export function ExecutionReceiptStrip({
  blocks,
  live = false,
  className,
}: {
  blocks: readonly MessageBlock[];
  live?: boolean;
  className?: string;
}) {
  const receipts = deriveExecutionReceipts(blocks, live);
  if (receipts.length === 0) return null;

  return (
    <div
      data-testid="execution-receipt-strip"
      className={cn("flex flex-wrap items-center gap-1.5", className)}
    >
      {receipts.map((item) => (
        <ChatEntityPill
          key={item.key}
          kind={item.kind}
          surface="receipt"
          label={item.label}
          state={item.state}
          receiptIcon={item.actionIcon}
        />
      ))}
    </div>
  );
}
