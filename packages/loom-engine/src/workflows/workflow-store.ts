import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  LoomWorkflowCreateInput,
  LoomWorkflowDefinition,
  LoomWorkflowEdge,
  LoomWorkflowNode,
  LoomWorkflowRun,
  LoomWorkflowRunStatus,
  LoomWorkflowStepRun,
  LoomWorkflowSummary,
  LoomWorkflowUpdateInput,
} from "@loom/contracts/workflow-graph";
import { isProcessAlive } from "../atomic-fs.js";
import { pickLoomText } from "../locale-utils.js";
import { createDefaultPresetWorkflows, localizePresetWorkflow } from "./workflow-presets.js";

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class LoomWorkflowStore {
  readonly #db: DatabaseSync;

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true });
    this.#db = new DatabaseSync(join(dataDir, "loom-workflows.sqlite"));
    this.#db.exec("PRAGMA journal_mode = WAL;");
    this.#db.exec("PRAGMA busy_timeout = 5000;");
    this.#initSchema();
    this.markInterruptedRunsOnStartup();
    this.#seedPresetsIfNeeded();
  }

  #initSchema(): void {
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS workflow_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workflows (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        icon TEXT,
        nodes_json TEXT NOT NULL,
        edges_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workflow_runs (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL,
        status TEXT NOT NULL,
        trigger_input TEXT,
        agent_id TEXT,
        project_id TEXT,
        skip_canvas_delivery INTEGER NOT NULL DEFAULT 0,
        waiting_node_id TEXT,
        step_runs_json TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        finished_at INTEGER,
        error TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_workflow_runs_wf_started
        ON workflow_runs(workflow_id, started_at DESC);
    `);

    const cols = this.#db.prepare("PRAGMA table_info(workflow_runs)").all() as Array<{
      name?: string;
    }>;
    if (!cols.some((c) => c.name === "skip_canvas_delivery")) {
      this.#db.exec(
        "ALTER TABLE workflow_runs ADD COLUMN skip_canvas_delivery INTEGER NOT NULL DEFAULT 0;",
      );
    }
    if (!cols.some((c) => c.name === "owner_pid")) {
      this.#db.exec("ALTER TABLE workflow_runs ADD COLUMN owner_pid INTEGER;");
    }
  }

  markInterruptedRunsOnStartup(reason?: string, locale?: string | null): number {
    const effectiveReason =
      reason ??
      pickLoomText(
        locale,
        "服务重启，工作流执行已中断，可点击重跑继续",
        "Service restarted; workflow execution was interrupted. Click Run Again to resume.",
      );
    const rows = this.#db
      .prepare("SELECT * FROM workflow_runs WHERE status = 'running'")
      .all() as Array<Record<string, unknown>>;
    if (rows.length === 0) return 0;
    const now = Date.now();
    let recovered = 0;
    for (const row of rows) {
      // Never kill a workflow currently running in another live OS process (e.g. API vs Worker).
      const ownerPid = typeof row.owner_pid === "number" ? row.owner_pid : null;
      if (ownerPid !== null && ownerPid !== process.pid && isProcessAlive(ownerPid)) {
        continue;
      }
      const run = this.#rowToRun(row);
      const nextSteps: Record<string, LoomWorkflowStepRun> = { ...run.stepRuns };
      for (const [nodeId, step] of Object.entries(nextSteps)) {
        if (step.status === "running") {
          nextSteps[nodeId] = {
            ...step,
            status: "failed",
            finishedAt: now,
            error: effectiveReason,
          };
        }
      }
      this.saveRun({
        ...run,
        status: "failed",
        waitingNodeId: null,
        stepRuns: nextSteps,
        finishedAt: now,
        error: effectiveReason,
      });
      recovered += 1;
    }
    return recovered;
  }

  #seedPresetsIfNeeded(): void {
    const metaRow = this.#db
      .prepare("SELECT value FROM workflow_meta WHERE key = 'presets_seeded'")
      .get() as { value: string } | undefined;
    if (metaRow?.value === "1") return;

    const countRow = this.#db.prepare("SELECT COUNT(*) as cnt FROM workflows").get() as {
      cnt: number;
    };
    if (countRow.cnt === 0) {
      for (const preset of createDefaultPresetWorkflows()) {
        this.create(preset);
      }
    }
    this.#db
      .prepare("INSERT OR REPLACE INTO workflow_meta (key, value) VALUES ('presets_seeded', '1')")
      .run();
  }

  #rowToWorkflow(row: Record<string, unknown>): LoomWorkflowDefinition {
    return {
      id: String(row.id),
      name: String(row.name),
      description: String(row.description ?? ""),
      ...(typeof row.icon === "string" && row.icon ? { icon: row.icon } : {}),
      nodes: parseJson<LoomWorkflowNode[]>(row.nodes_json as string, []),
      edges: parseJson<LoomWorkflowEdge[]>(row.edges_json as string, []),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  #rowToRun(row: Record<string, unknown>): LoomWorkflowRun {
    return {
      id: String(row.id),
      workflowId: String(row.workflow_id),
      status: row.status as LoomWorkflowRunStatus,
      ...(typeof row.trigger_input === "string" ? { triggerInput: row.trigger_input } : {}),
      ...(typeof row.agent_id === "string" ? { agentId: row.agent_id } : {}),
      ...(typeof row.project_id === "string" ? { projectId: row.project_id } : {}),
      ...(Number(row.skip_canvas_delivery) === 1 ? { skipCanvasDelivery: true } : {}),
      ...(row.waiting_node_id !== null && row.waiting_node_id !== undefined
        ? { waitingNodeId: String(row.waiting_node_id) }
        : { waitingNodeId: null }),
      stepRuns: parseJson<Record<string, LoomWorkflowStepRun>>(row.step_runs_json as string, {}),
      startedAt: Number(row.started_at),
      ...(typeof row.finished_at === "number" ? { finishedAt: row.finished_at } : {}),
      ...(typeof row.error === "string" && row.error ? { error: row.error } : {}),
    };
  }

  list(locale?: string | null): LoomWorkflowDefinition[] {
    const rows = this.#db
      .prepare("SELECT * FROM workflows ORDER BY updated_at DESC")
      .all() as Array<Record<string, unknown>>;
    const shouldLocalize = typeof locale === "string" && locale.trim().length > 0;
    return rows.map((row) => {
      const wf = this.#rowToWorkflow(row);
      return shouldLocalize ? localizePresetWorkflow(wf, locale) : wf;
    });
  }

  get(id: string, locale?: string | null): LoomWorkflowDefinition | null {
    const row = this.#db.prepare("SELECT * FROM workflows WHERE id = ?").get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    const wf = this.#rowToWorkflow(row);
    const shouldLocalize = typeof locale === "string" && locale.trim().length > 0;
    return shouldLocalize ? localizePresetWorkflow(wf, locale) : wf;
  }

  listWorkflows(locale?: string | null): LoomWorkflowDefinition[] {
    return this.list(locale);
  }

  getWorkflow(id: string, locale?: string | null): LoomWorkflowDefinition | null {
    return this.get(id, locale);
  }

  create(input: LoomWorkflowCreateInput, locale?: string | null): LoomWorkflowDefinition {
    const now = Date.now();
    const id = `wf-${randomUUID().slice(0, 10)}`;
    const defaultNodes: LoomWorkflowNode[] =
      input.nodes && input.nodes.length > 0
        ? [...input.nodes]
        : [
            {
              id: `node-${randomUUID().slice(0, 6)}`,
              kind: "trigger",
              title: pickLoomText(locale, "触发器", "Trigger"),
              subtitle: pickLoomText(locale, "表单入口", "Form Input"),
              position: { x: 100, y: 200 },
              config: { triggerType: "manual", defaultInput: "" },
            },
            {
              id: `node-${randomUUID().slice(0, 6)}`,
              kind: "llm",
              title: pickLoomText(locale, "AI 执行", "AI Run"),
              subtitle: pickLoomText(locale, "创意处理", "Creative Processing"),
              position: { x: 440, y: 200 },
              config: { prompt: "{{input}}" },
            },
          ];
    const defaultEdges: LoomWorkflowEdge[] =
      input.edges !== undefined
        ? [...input.edges]
        : defaultNodes.length >= 2
          ? [
              {
                id: `edge-${randomUUID().slice(0, 6)}`,
                source: defaultNodes[0]!.id,
                target: defaultNodes[1]!.id,
              },
            ]
          : [];

    this.#db
      .prepare(
        `INSERT INTO workflows (id, name, description, icon, nodes_json, edges_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.name.trim() || pickLoomText(locale, "未命名工作流", "Untitled Workflow"),
        input.description?.trim() ?? "",
        input.icon ?? "hub",
        JSON.stringify(defaultNodes),
        JSON.stringify(defaultEdges),
        now,
        now,
      );

    return this.get(id, locale)!;
  }

  update(
    id: string,
    patch: LoomWorkflowUpdateInput,
    locale?: string | null,
  ): LoomWorkflowDefinition {
    const existing = this.get(id);
    if (!existing) {
      throw new Error(`Workflow not found: ${id}`);
    }
    const now = Date.now();
    const name = patch.name !== undefined ? patch.name.trim() || existing.name : existing.name;
    const description =
      patch.description !== undefined ? patch.description.trim() : existing.description;
    const icon = patch.icon !== undefined ? patch.icon : existing.icon;
    const nodes = patch.nodes !== undefined ? patch.nodes : existing.nodes;
    const edges = patch.edges !== undefined ? patch.edges : existing.edges;

    this.#db
      .prepare(
        `UPDATE workflows
         SET name = ?, description = ?, icon = ?, nodes_json = ?, edges_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(name, description, icon ?? null, JSON.stringify(nodes), JSON.stringify(edges), now, id);

    return this.get(id, locale)!;
  }

  delete(id: string): boolean {
    const existing = this.get(id);
    if (!existing) return false;
    this.#db.prepare("DELETE FROM workflow_runs WHERE workflow_id = ?").run(id);
    this.#db.prepare("DELETE FROM workflows WHERE id = ?").run(id);
    return true;
  }

  listRuns(workflowId: string, limit = 25): LoomWorkflowRun[] {
    const rows = this.#db
      .prepare("SELECT * FROM workflow_runs WHERE workflow_id = ? ORDER BY started_at DESC LIMIT ?")
      .all(workflowId, limit) as Array<Record<string, unknown>>;
    return rows.map((row) => this.#rowToRun(row));
  }

  getRun(runId: string): LoomWorkflowRun | null {
    const row = this.#db.prepare("SELECT * FROM workflow_runs WHERE id = ?").get(runId) as
      | Record<string, unknown>
      | undefined;
    return row ? this.#rowToRun(row) : null;
  }

  saveRun(run: LoomWorkflowRun): LoomWorkflowRun {
    this.#db
      .prepare(
        `INSERT OR REPLACE INTO workflow_runs
         (id, workflow_id, status, trigger_input, agent_id, project_id, skip_canvas_delivery, waiting_node_id, step_runs_json, started_at, finished_at, error, owner_pid)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        run.id,
        run.workflowId,
        run.status,
        run.triggerInput ?? null,
        run.agentId ?? null,
        run.projectId ?? null,
        run.skipCanvasDelivery ? 1 : 0,
        run.waitingNodeId ?? null,
        JSON.stringify(run.stepRuns),
        run.startedAt,
        run.finishedAt ?? null,
        run.error ?? null,
        run.status === "running" ? process.pid : null,
      );
    return run;
  }

  listSummaries(locale?: string | null): LoomWorkflowSummary[] {
    const workflows = this.list(locale);
    return workflows.map((workflow) => {
      const latestRow = this.#db
        .prepare(
          "SELECT * FROM workflow_runs WHERE workflow_id = ? ORDER BY started_at DESC LIMIT 1",
        )
        .get(workflow.id) as Record<string, unknown> | undefined;
      const countRow = this.#db
        .prepare("SELECT COUNT(*) as cnt FROM workflow_runs WHERE workflow_id = ?")
        .get(workflow.id) as { cnt: number };
      return {
        workflow,
        latestRun: latestRow ? this.#rowToRun(latestRow) : null,
        runCount: countRow?.cnt ?? 0,
      };
    });
  }

  close(): void {
    this.#db.close();
  }
}
