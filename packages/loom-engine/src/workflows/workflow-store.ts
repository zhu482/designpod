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
} from "@designpod/canvas-contracts/workflow-graph";
import { isProcessAlive } from "../atomic-fs.js";
import { pickLoomText } from "../locale-utils.js";
import type { LoomMediaSecretCipher } from "../media/config-store.js";
import { computeWorkflowScheduleIndex } from "./schedule-math.js";
import { localizePresetWorkflow } from "./workflow-presets.js";

export type LoomWorkflowErrorKind = "NOT_FOUND" | "CONFLICT" | "BAD_REQUEST";

export class LoomWorkflowError extends Error {
  readonly kind: LoomWorkflowErrorKind;
  readonly code: string;

  constructor(kind: LoomWorkflowErrorKind, message: string, code?: string) {
    super(message);
    this.name = "LoomWorkflowError";
    this.kind = kind;
    this.code = code ?? `WORKFLOW_${kind}`;
  }
}

export interface LoomWorkflowStoreOptions {
  /** Optional cipher used to encrypt trigger webhook secrets at rest. */
  readonly cipher?: LoomMediaSecretCipher | undefined;
  /**
   * Whether opening this store should recover orphaned `running` runs from crashed instances.
   * Defaults to `true` for startup stores; set to `false` for short-lived read-only readers.
   */
  readonly recoverOnOpen?: boolean | undefined;
  /** Optional explicit owner instance ID (primarily for tests). */
  readonly instanceId?: string | undefined;
  /** Optional callback invoked after any workflow or run write commits. */
  readonly onChanged?: (() => void) | undefined;
}

export interface SaveRunOptions {
  /**
   * When true, refuses to overwrite a run that is already `cancelled` or whose workflow/run row
   * has been deleted (prevents cross-process cancel resurrection).
   */
  readonly rejectIfCancelled?: boolean | undefined;
  /**
   * When set, requires the persisted run status to match before writing (prevents double-submit
   * races such as concurrent approval submissions).
   */
  readonly expectedStatus?: LoomWorkflowRunStatus | undefined;
  /**
   * When set, requires the persisted run revision to match before writing.
   */
  readonly expectedRevision?: number | undefined;
}

export interface SaveRunResult {
  readonly saved: boolean;
  readonly reason?: "cancelled" | "deleted" | "conflict" | undefined;
  readonly run: LoomWorkflowRun | null;
}

export interface WorkflowWebhookLookup {
  readonly workflowId: string;
  readonly webhookId: string;
  readonly hasSecret: boolean;
}

const activeStoreInstanceIds = new Set<string>();

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export class LoomWorkflowStore {
  readonly #db: DatabaseSync;
  readonly #cipher: LoomMediaSecretCipher | undefined;
  readonly #instanceId: string;
  readonly #onChanged: (() => void) | undefined;
  #closed = false;

  constructor(dataDir: string, options?: LoomWorkflowStoreOptions) {
    mkdirSync(dataDir, { recursive: true });
    this.#cipher = options?.cipher;
    this.#instanceId = options?.instanceId?.trim() || `wfs-${randomUUID()}`;
    this.#onChanged = options?.onChanged;
    this.#db = new DatabaseSync(join(dataDir, "loom-workflows.sqlite"));
    this.#db.exec("PRAGMA busy_timeout = 5000;");
    this.#db.exec("PRAGMA journal_mode = WAL;");
    this.#initSchema();
    activeStoreInstanceIds.add(this.#instanceId);
    if (options?.recoverOnOpen !== false) {
      this.markInterruptedRunsOnStartup();
    }
  }

  get instanceId(): string {
    return this.#instanceId;
  }

  get isClosed(): boolean {
    return this.#closed;
  }

  #initSchema(): void {
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS workflow_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workflows (
        id TEXT PRIMARY KEY,
        revision INTEGER NOT NULL DEFAULT 1,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        icon TEXT,
        nodes_json TEXT NOT NULL,
        edges_json TEXT NOT NULL,
        has_schedule INTEGER NOT NULL DEFAULT 0,
        next_run_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workflow_runs (
        id TEXT PRIMARY KEY,
        run_number INTEGER NOT NULL DEFAULT 0,
        revision INTEGER NOT NULL DEFAULT 1,
        workflow_id TEXT NOT NULL,
        status TEXT NOT NULL,
        trigger_input TEXT,
        agent_id TEXT,
        project_id TEXT,
        locale TEXT,
        skip_canvas_delivery INTEGER NOT NULL DEFAULT 0,
        waiting_node_id TEXT,
        step_runs_json TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        finished_at INTEGER,
        error TEXT,
        owner_pid INTEGER,
        owner_instance_id TEXT
      );

      CREATE TABLE IF NOT EXISTS workflow_webhook_secrets (
        workflow_id TEXT PRIMARY KEY,
        webhook_id TEXT NOT NULL UNIQUE,
        encrypted_secret TEXT,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_workflow_runs_wf_started
        ON workflow_runs(workflow_id, started_at DESC);

      CREATE INDEX IF NOT EXISTS idx_workflow_runs_status
        ON workflow_runs(status);

      CREATE INDEX IF NOT EXISTS idx_workflow_webhook_id
        ON workflow_webhook_secrets(webhook_id);
    `);

    const ensureCols = (table: string, defs: ReadonlyArray<readonly [string, string]>) => {
      const cols = new Set(
        (this.#db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>).map(
          (c) => c.name,
        ),
      );
      for (const [name, ddl] of defs) {
        if (!cols.has(name)) this.#db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl};`);
      }
    };
    ensureCols("workflows", [
      ["revision", "revision INTEGER NOT NULL DEFAULT 1"],
      ["preset_id", "preset_id TEXT"],
      ["has_schedule", "has_schedule INTEGER NOT NULL DEFAULT 0"],
      ["next_run_at", "next_run_at INTEGER"],
    ]);
    this.#db.exec(
      "CREATE INDEX IF NOT EXISTS idx_workflows_schedule_due ON workflows(has_schedule, next_run_at) WHERE has_schedule = 1;",
    );
    if (this.getMeta("schedule_index_v1") !== "1") {
      const legacyRows = this.#db.prepare("SELECT id, nodes_json FROM workflows").all() as Array<{
        id?: unknown;
        nodes_json?: unknown;
      }>;
      const nowDate = new Date();
      const updateStmt = this.#db.prepare(
        "UPDATE workflows SET has_schedule = ?, next_run_at = ? WHERE id = ?",
      );
      for (const row of legacyRows) {
        if (typeof row.id !== "string" || typeof row.nodes_json !== "string") continue;
        const idx = computeWorkflowScheduleIndex(
          parseJson<LoomWorkflowNode[]>(row.nodes_json, []),
          nowDate,
        );
        updateStmt.run(idx.hasSchedule ? 1 : 0, idx.nextRunAt, row.id);
      }
      this.setMeta("schedule_index_v1", "1");
    }
    ensureCols("workflow_runs", [
      ["skip_canvas_delivery", "skip_canvas_delivery INTEGER NOT NULL DEFAULT 0"],
      ["owner_pid", "owner_pid INTEGER"],
      ["owner_instance_id", "owner_instance_id TEXT"],
      ["revision", "revision INTEGER NOT NULL DEFAULT 1"],
      ["run_number", "run_number INTEGER NOT NULL DEFAULT 0"],
      ["locale", "locale TEXT"],
    ]);
  }

  #withTransaction<T>(fn: () => T): T {
    this.#db.exec("BEGIN IMMEDIATE;");
    try {
      const result = fn();
      this.#db.exec("COMMIT;");
      return result;
    } catch (err) {
      try {
        this.#db.exec("ROLLBACK;");
      } catch {
        // Ignore rollback failure if transaction already aborted.
      }
      throw err;
    }
  }

  #encryptSecret(plaintext: string): string {
    if (this.#cipher?.canPersist()) {
      return `enc:${this.#cipher.encrypt(plaintext).toString("base64")}`;
    }
    return `raw:${plaintext}`;
  }

  #decryptSecret(stored: string | null | undefined): string | null {
    if (!stored) return null;
    if (stored.startsWith("enc:")) {
      if (!this.#cipher) return null;
      try {
        return this.#cipher.decrypt(Buffer.from(stored.slice(4), "base64"));
      } catch {
        return null;
      }
    }
    if (stored.startsWith("raw:")) {
      return stored.slice(4);
    }
    return stored;
  }

  #getWebhookRecord(
    workflowId: string,
  ): { webhookId: string; encryptedSecret: string | null } | null {
    const row = this.#db
      .prepare(
        "SELECT webhook_id, encrypted_secret FROM workflow_webhook_secrets WHERE workflow_id = ?",
      )
      .get(workflowId) as { webhook_id?: unknown; encrypted_secret?: unknown } | undefined;
    if (!row || typeof row.webhook_id !== "string") return null;
    return {
      webhookId: row.webhook_id,
      encryptedSecret:
        typeof row.encrypted_secret === "string" && row.encrypted_secret.length > 0
          ? row.encrypted_secret
          : null,
    };
  }

  /**
   * Extracts any plaintext `webhookSecret` from trigger nodes, persists it encrypted in
   * `workflow_webhook_secrets`, and returns sanitized nodes stripped of plaintext secrets.
   */
  #extractAndSanitizeWebhookSecrets(
    workflowId: string,
    nodes: readonly LoomWorkflowNode[],
    now: number,
  ): LoomWorkflowNode[] {
    const existing = this.#getWebhookRecord(workflowId);
    let webhookId = existing?.webhookId;
    let encryptedSecret = existing?.encryptedSecret ?? null;
    let needsWebhookRow = false;

    const sanitized = nodes.map((node) => {
      if (node.kind !== "trigger" || !isPlainRecord(node.config)) {
        return node;
      }
      const nextConfig: Record<string, unknown> = { ...node.config };
      const rawSecret = nextConfig.webhookSecret;
      const clearSecret = nextConfig.clearWebhookSecret === true;
      delete nextConfig.webhookSecret;
      delete nextConfig.clearWebhookSecret;

      const isWebhookTrigger =
        nextConfig.triggerType === "webhook" || typeof rawSecret === "string";

      if (isWebhookTrigger) {
        needsWebhookRow = true;
        if (!webhookId) {
          webhookId = `whk-${randomUUID().replace(/-/g, "").slice(0, 16)}`;
        }
        if (clearSecret) {
          encryptedSecret = null;
        } else if (typeof rawSecret === "string") {
          const trimmed = rawSecret.trim();
          if (trimmed.length > 0) {
            encryptedSecret = this.#encryptSecret(trimmed);
          } else if (rawSecret === "") {
            encryptedSecret = null;
          }
        }
        nextConfig.webhookId = webhookId;
        nextConfig.hasWebhookSecret = Boolean(encryptedSecret);
      } else {
        delete nextConfig.webhookId;
        delete nextConfig.hasWebhookSecret;
      }

      return {
        ...node,
        config: nextConfig,
      };
    });

    if (needsWebhookRow && webhookId) {
      this.#db
        .prepare(
          `INSERT INTO workflow_webhook_secrets (workflow_id, webhook_id, encrypted_secret, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(workflow_id) DO UPDATE SET
             webhook_id = excluded.webhook_id,
             encrypted_secret = excluded.encrypted_secret,
             updated_at = excluded.updated_at`,
        )
        .run(workflowId, webhookId, encryptedSecret, now);
    } else if (existing) {
      this.#db
        .prepare("DELETE FROM workflow_webhook_secrets WHERE workflow_id = ?")
        .run(workflowId);
    }

    return sanitized;
  }

  /**
   * Ensures legacy rows that still had plaintext `webhookSecret` inside `nodes_json` are never
   * leaked back on read, while preserving `webhookId` and `hasWebhookSecret`.
   */
  #sanitizeNodesOnRead(workflowId: string, nodes: readonly LoomWorkflowNode[]): LoomWorkflowNode[] {
    const record = this.#getWebhookRecord(workflowId);
    let legacyPlaintextSecret: string | null = null;
    const sanitized = nodes.map((node) => {
      if (node.kind !== "trigger" || !isPlainRecord(node.config)) return node;
      const rawSecret =
        typeof node.config.webhookSecret === "string" ? node.config.webhookSecret.trim() : "";
      if (rawSecret) {
        legacyPlaintextSecret = rawSecret;
      }
      const hasLegacySecret = Boolean(rawSecret);
      const hasStoredSecret = Boolean(record?.encryptedSecret);
      const effectiveWebhookId =
        record?.webhookId ??
        (typeof node.config.webhookId === "string" && node.config.webhookId.trim()
          ? node.config.webhookId.trim()
          : undefined);
      if (
        !("webhookSecret" in node.config) &&
        !("clearWebhookSecret" in node.config) &&
        (!effectiveWebhookId || node.config.webhookId === effectiveWebhookId) &&
        (!record || node.config.hasWebhookSecret === hasStoredSecret)
      ) {
        return node;
      }
      const nextConfig: Record<string, unknown> = { ...node.config };
      delete nextConfig.webhookSecret;
      delete nextConfig.clearWebhookSecret;
      if (effectiveWebhookId) nextConfig.webhookId = effectiveWebhookId;
      if (effectiveWebhookId || hasLegacySecret || record) {
        nextConfig.hasWebhookSecret = hasStoredSecret || hasLegacySecret;
      }
      return { ...node, config: nextConfig };
    });

    // Only persist lazy migration when a real encryption cipher is available so
    // read-only callers never downgrade plaintext secrets into `raw:` rows.
    if (this.#cipher?.canPersist()) {
      if (legacyPlaintextSecret && !record?.encryptedSecret) {
        const now = Date.now();
        const webhookId = record?.webhookId ?? `whk-${randomUUID().replace(/-/g, "").slice(0, 16)}`;
        this.#db
          .prepare(
            `INSERT INTO workflow_webhook_secrets (workflow_id, webhook_id, encrypted_secret, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(workflow_id) DO UPDATE SET
               encrypted_secret = excluded.encrypted_secret,
               updated_at = excluded.updated_at`,
          )
          .run(workflowId, webhookId, this.#encryptSecret(legacyPlaintextSecret), now);
      } else if (record?.encryptedSecret?.startsWith("raw:")) {
        const plaintext = record.encryptedSecret.slice(4);
        if (plaintext) {
          this.#db
            .prepare(
              `UPDATE workflow_webhook_secrets
               SET encrypted_secret = ?, updated_at = ?
               WHERE workflow_id = ?`,
            )
            .run(this.#encryptSecret(plaintext), Date.now(), workflowId);
        }
      }
    }

    return sanitized;
  }

  getWebhookSecret(workflowId: string): string | null {
    const record = this.#getWebhookRecord(workflowId);
    if (record?.encryptedSecret) {
      return this.#decryptSecret(record.encryptedSecret);
    }
    // Fallback for legacy unmigrated rows before first read/update.
    const row = this.#db.prepare("SELECT nodes_json FROM workflows WHERE id = ?").get(workflowId) as
      | { nodes_json?: unknown }
      | undefined;
    if (!row || typeof row.nodes_json !== "string") return null;
    const nodes = parseJson<LoomWorkflowNode[]>(row.nodes_json, []);
    const trigger = nodes.find((n) => n.kind === "trigger");
    if (
      trigger &&
      isPlainRecord(trigger.config) &&
      typeof trigger.config.webhookSecret === "string"
    ) {
      const trimmed = trigger.config.webhookSecret.trim();
      return trimmed || null;
    }
    return null;
  }

  findWorkflowByWebhookId(webhookId: string): WorkflowWebhookLookup | null {
    const trimmed = webhookId.trim();
    if (!trimmed) return null;
    const row = this.#db
      .prepare(
        "SELECT workflow_id, webhook_id, encrypted_secret FROM workflow_webhook_secrets WHERE webhook_id = ?",
      )
      .get(trimmed) as
      | { workflow_id?: unknown; webhook_id?: unknown; encrypted_secret?: unknown }
      | undefined;
    if (!row || typeof row.workflow_id !== "string" || typeof row.webhook_id !== "string") {
      return null;
    }
    return {
      workflowId: row.workflow_id,
      webhookId: row.webhook_id,
      hasSecret: typeof row.encrypted_secret === "string" && row.encrypted_secret.length > 0,
    };
  }

  getMeta(key: string): string | null {
    const row = this.#db.prepare("SELECT value FROM workflow_meta WHERE key = ?").get(key) as
      | { value?: unknown }
      | undefined;
    return typeof row?.value === "string" ? row.value : null;
  }

  setMeta(key: string, value: string): void {
    this.#db
      .prepare(
        `INSERT INTO workflow_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(key, value);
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
      const ownerInstanceId =
        typeof row.owner_instance_id === "string" && row.owner_instance_id.trim()
          ? row.owner_instance_id.trim()
          : null;
      const ownerPid = typeof row.owner_pid === "number" ? row.owner_pid : null;
      if (ownerPid !== null && ownerPid !== process.pid) {
        // Owned by another OS process (e.g. API vs Worker): preserve while that PID is alive.
        if (isProcessAlive(ownerPid)) {
          continue;
        }
      } else if (ownerInstanceId && activeStoreInstanceIds.has(ownerInstanceId)) {
        // Owned by an active live LoomWorkflowStore instance in this same process: never kill it.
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
      const res = this.saveRunConditional(
        {
          ...run,
          status: "failed",
          waitingNodeId: null,
          stepRuns: nextSteps,
          finishedAt: now,
          error: effectiveReason,
        },
        { expectedStatus: "running", expectedRevision: run.revision },
      );
      if (res.saved) {
        recovered += 1;
      }
    }
    return recovered;
  }

  #rowToWorkflow(row: Record<string, unknown>): LoomWorkflowDefinition {
    const id = String(row.id);
    const rawNodes = parseJson<LoomWorkflowNode[]>(row.nodes_json as string, []);
    const nodes = this.#sanitizeNodesOnRead(id, rawNodes);
    const revision = typeof row.revision === "number" && row.revision > 0 ? row.revision : 1;
    return {
      id,
      ...(typeof row.preset_id === "string" && row.preset_id ? { presetId: row.preset_id } : {}),
      revision,
      name: String(row.name),
      description: String(row.description ?? ""),
      ...(typeof row.icon === "string" && row.icon ? { icon: row.icon } : {}),
      nodes,
      edges: parseJson<LoomWorkflowEdge[]>(row.edges_json as string, []),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  #rowToRun(row: Record<string, unknown>): LoomWorkflowRun {
    const runNumber =
      typeof row.run_number === "number" && row.run_number > 0 ? row.run_number : undefined;
    const revision = typeof row.revision === "number" && row.revision > 0 ? row.revision : 1;
    return {
      id: String(row.id),
      ...(runNumber !== undefined ? { runNumber } : {}),
      revision,
      workflowId: String(row.workflow_id),
      status: row.status as LoomWorkflowRunStatus,
      ...(typeof row.trigger_input === "string" ? { triggerInput: row.trigger_input } : {}),
      ...(typeof row.agent_id === "string" ? { agentId: row.agent_id } : {}),
      ...(typeof row.project_id === "string" ? { projectId: row.project_id } : {}),
      ...(typeof row.locale === "string" && row.locale ? { locale: row.locale } : {}),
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

  /**
   * Returns only scheduled workflows whose persisted `next_run_at` is due at `nowMs` (or whose
   * `updated_at > nowMs` for synthetic time-travel tests), avoiding full-table JSON parsing on ticks.
   */
  listDueScheduled(nowMs: number): LoomWorkflowDefinition[] {
    const rows = this.#db
      .prepare(
        `SELECT * FROM workflows
         WHERE has_schedule = 1
           AND (next_run_at IS NULL OR next_run_at <= ? OR updated_at > ?)
         ORDER BY next_run_at ASC`,
      )
      .all(nowMs, nowMs) as Array<Record<string, unknown>>;
    return rows.map((row) => this.#rowToWorkflow(row));
  }

  /** Updates the persisted scheduler index without bumping workflow revision or updated_at. */
  updateScheduleIndex(workflowId: string, hasSchedule: boolean, nextRunAt: number | null): void {
    this.#db
      .prepare("UPDATE workflows SET has_schedule = ?, next_run_at = ? WHERE id = ?")
      .run(hasSchedule ? 1 : 0, nextRunAt, workflowId);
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

    this.#withTransaction(() => {
      const sanitizedNodes = this.#extractAndSanitizeWebhookSecrets(id, defaultNodes, now);
      const schedIdx = computeWorkflowScheduleIndex(sanitizedNodes, new Date(now));
      this.#db
        .prepare(
          `INSERT INTO workflows (id, preset_id, revision, name, description, icon, nodes_json, edges_json, has_schedule, next_run_at, created_at, updated_at)
           VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.presetId?.trim() || null,
          input.name.trim() || pickLoomText(locale, "未命名工作流", "Untitled Workflow"),
          input.description?.trim() ?? "",
          input.icon ?? "hub",
          JSON.stringify(sanitizedNodes),
          JSON.stringify(defaultEdges),
          schedIdx.hasSchedule ? 1 : 0,
          schedIdx.nextRunAt,
          now,
          now,
        );
    });

    const created = this.get(id, locale)!;
    this.#onChanged?.();
    return created;
  }

  update(
    id: string,
    patch: LoomWorkflowUpdateInput,
    locale?: string | null,
  ): LoomWorkflowDefinition {
    this.#withTransaction(() => {
      const existingRow = this.#db.prepare("SELECT * FROM workflows WHERE id = ?").get(id) as
        | Record<string, unknown>
        | undefined;
      if (!existingRow) {
        throw new LoomWorkflowError("NOT_FOUND", `Workflow not found: ${id}`);
      }
      const currentRevision =
        typeof existingRow.revision === "number" && existingRow.revision > 0
          ? existingRow.revision
          : 1;
      if (patch.expectedRevision !== undefined && patch.expectedRevision !== currentRevision) {
        throw new LoomWorkflowError(
          "CONFLICT",
          pickLoomText(
            locale,
            `工作流版本冲突（当前版本 ${currentRevision}，提交版本 ${patch.expectedRevision}），请刷新后重试`,
            `Workflow revision conflict (current ${currentRevision}, expected ${patch.expectedRevision}). Please refresh and retry.`,
          ),
          "WORKFLOW_REVISION_CONFLICT",
        );
      }

      const existing = this.#rowToWorkflow(existingRow);
      const now = Date.now();
      const name = patch.name !== undefined ? patch.name.trim() || existing.name : existing.name;
      const description =
        patch.description !== undefined ? patch.description.trim() : existing.description;
      const icon = patch.icon !== undefined ? patch.icon : existing.icon;
      const rawNodes = patch.nodes !== undefined ? patch.nodes : existing.nodes;
      const nodes = this.#extractAndSanitizeWebhookSecrets(id, rawNodes, now);
      const edges = patch.edges !== undefined ? patch.edges : existing.edges;
      const nextRevision = currentRevision + 1;
      const schedIdx = computeWorkflowScheduleIndex(nodes, new Date(now));

      this.#db
        .prepare(
          `UPDATE workflows
           SET revision = ?, name = ?, description = ?, icon = ?, nodes_json = ?, edges_json = ?, has_schedule = ?, next_run_at = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          nextRevision,
          name,
          description,
          icon ?? null,
          JSON.stringify(nodes),
          JSON.stringify(edges),
          schedIdx.hasSchedule ? 1 : 0,
          schedIdx.nextRunAt,
          now,
          id,
        );
    });

    const updated = this.get(id, locale)!;
    this.#onChanged?.();
    return updated;
  }

  delete(id: string): boolean {
    const deleted = this.#withTransaction(() => {
      const existing = this.#db.prepare("SELECT id FROM workflows WHERE id = ?").get(id) as
        | { id?: unknown }
        | undefined;
      if (!existing) return false;
      this.#db.prepare("DELETE FROM workflow_runs WHERE workflow_id = ?").run(id);
      this.#db.prepare("DELETE FROM workflow_webhook_secrets WHERE workflow_id = ?").run(id);
      this.#db.prepare("DELETE FROM workflows WHERE id = ?").run(id);
      return true;
    });
    if (deleted) this.#onChanged?.();
    return deleted;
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

  saveRunConditional(run: LoomWorkflowRun, options?: SaveRunOptions): SaveRunResult {
    const result = this.#withTransaction<SaveRunResult>(() => {
      const existingRow = this.#db
        .prepare("SELECT status, revision, run_number FROM workflow_runs WHERE id = ?")
        .get(run.id) as { status?: unknown; revision?: unknown; run_number?: unknown } | undefined;

      if (existingRow) {
        const currentStatus = String(existingRow.status) as LoomWorkflowRunStatus;
        const currentRev =
          typeof existingRow.revision === "number" && existingRow.revision > 0
            ? existingRow.revision
            : 1;
        if (options?.rejectIfCancelled && currentStatus === "cancelled") {
          return { saved: false, reason: "cancelled", run: this.getRun(run.id) };
        }
        if (options?.expectedStatus && currentStatus !== options.expectedStatus) {
          return { saved: false, reason: "conflict", run: this.getRun(run.id) };
        }
        if (options?.expectedRevision !== undefined && currentRev !== options.expectedRevision) {
          return { saved: false, reason: "conflict", run: this.getRun(run.id) };
        }
        const nextRev = currentRev + 1;
        const existingRunNum =
          typeof existingRow.run_number === "number" && existingRow.run_number > 0
            ? existingRow.run_number
            : (run.runNumber ?? 0);

        this.#db
          .prepare(
            `UPDATE workflow_runs
             SET revision = ?, run_number = ?, workflow_id = ?, status = ?, trigger_input = ?,
                 agent_id = ?, project_id = ?, locale = ?, skip_canvas_delivery = ?,
                 waiting_node_id = ?, step_runs_json = ?, started_at = ?, finished_at = ?,
                 error = ?, owner_pid = ?, owner_instance_id = ?
             WHERE id = ?`,
          )
          .run(
            nextRev,
            existingRunNum,
            run.workflowId,
            run.status,
            run.triggerInput ?? null,
            run.agentId ?? null,
            run.projectId ?? null,
            run.locale ?? null,
            run.skipCanvasDelivery ? 1 : 0,
            run.waitingNodeId ?? null,
            JSON.stringify(run.stepRuns),
            run.startedAt,
            run.finishedAt ?? null,
            run.error ?? null,
            run.status === "running" ? process.pid : null,
            run.status === "running" ? this.#instanceId : null,
            run.id,
          );
        return {
          saved: true,
          run: {
            ...run,
            revision: nextRev,
            ...(existingRunNum > 0 ? { runNumber: existingRunNum } : {}),
          },
        };
      }

      if (options?.rejectIfCancelled) {
        // Row was deleted while running (e.g. workflow deleted) — do not resurrect orphan run.
        const wfExists = this.#db
          .prepare("SELECT id FROM workflows WHERE id = ?")
          .get(run.workflowId);
        if (!wfExists) {
          return { saved: false, reason: "deleted", run: null };
        }
      }
      if (options?.expectedStatus || options?.expectedRevision !== undefined) {
        return { saved: false, reason: "conflict", run: null };
      }

      let runNumber = run.runNumber ?? 0;
      if (runNumber <= 0) {
        const maxRow = this.#db
          .prepare(
            "SELECT COALESCE(MAX(run_number), 0) as max_num FROM workflow_runs WHERE workflow_id = ?",
          )
          .get(run.workflowId) as { max_num?: number } | undefined;
        runNumber = (typeof maxRow?.max_num === "number" ? maxRow.max_num : 0) + 1;
      }

      this.#db
        .prepare(
          `INSERT INTO workflow_runs
           (id, run_number, revision, workflow_id, status, trigger_input, agent_id, project_id, locale,
            skip_canvas_delivery, waiting_node_id, step_runs_json, started_at, finished_at, error,
            owner_pid, owner_instance_id)
           VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          run.id,
          runNumber,
          run.workflowId,
          run.status,
          run.triggerInput ?? null,
          run.agentId ?? null,
          run.projectId ?? null,
          run.locale ?? null,
          run.skipCanvasDelivery ? 1 : 0,
          run.waitingNodeId ?? null,
          JSON.stringify(run.stepRuns),
          run.startedAt,
          run.finishedAt ?? null,
          run.error ?? null,
          run.status === "running" ? process.pid : null,
          run.status === "running" ? this.#instanceId : null,
        );

      // Retain at most 50 historical terminal runs per workflow so SQLite stays compact.
      this.#db
        .prepare(
          `DELETE FROM workflow_runs
           WHERE workflow_id = ?
             AND status NOT IN ('running', 'waiting')
             AND id NOT IN (
               SELECT id FROM workflow_runs
               WHERE workflow_id = ?
               ORDER BY started_at DESC
               LIMIT 50
             )`,
        )
        .run(run.workflowId, run.workflowId);

      return {
        saved: true,
        run: {
          ...run,
          revision: 1,
          runNumber,
        },
      };
    });
    if (result.saved) this.#onChanged?.();
    return result;
  }

  saveRun(run: LoomWorkflowRun): LoomWorkflowRun {
    const res = this.saveRunConditional(run);
    return res.run ?? run;
  }

  listSummaries(locale?: string | null): LoomWorkflowSummary[] {
    const workflows = this.list(locale);
    if (workflows.length === 0) return [];
    const countRows = this.#db
      .prepare("SELECT workflow_id, COUNT(*) as cnt FROM workflow_runs GROUP BY workflow_id")
      .all() as Array<{ workflow_id?: string; cnt?: number }>;
    const countByWorkflowId = new Map<string, number>();
    for (const row of countRows) {
      if (typeof row.workflow_id === "string") {
        countByWorkflowId.set(row.workflow_id, Number(row.cnt ?? 0));
      }
    }
    const latestRows = this.#db
      .prepare(
        `SELECT * FROM (
           SELECT *, ROW_NUMBER() OVER (PARTITION BY workflow_id ORDER BY started_at DESC, rowid DESC) AS rn
           FROM workflow_runs
         ) WHERE rn = 1`,
      )
      .all() as Array<Record<string, unknown>>;
    const latestByWorkflowId = new Map<string, LoomWorkflowRun>();
    for (const row of latestRows) {
      const parsed = this.#rowToRun(row);
      latestByWorkflowId.set(parsed.workflowId, parsed);
    }
    return workflows.map((workflow) => ({
      workflow,
      latestRun: latestByWorkflowId.get(workflow.id) ?? null,
      runCount: countByWorkflowId.get(workflow.id) ?? 0,
    }));
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    activeStoreInstanceIds.delete(this.#instanceId);
    this.#db.close();
  }
}
