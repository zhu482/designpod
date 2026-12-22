import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import * as readline from "node:readline";
import type {
  DesignSystemColorHue,
  DesignSystemFontStyle,
  DesignSystemTone,
} from "@designpod/canvas-contracts/design-system-filters";
import {
  EMPTY_DESIGN_SYSTEM_FILTERS,
  matchesDesignSystemFilters,
} from "@designpod/canvas-contracts/design-system-filters";
import type { LoomCanvasRecord } from "@designpod/canvas-contracts/ipc";
import { isLoomMediaProviderReady } from "@designpod/canvas-contracts/ipc";
import type { SearchableLibraryAssetKind } from "./agent-tools/library-assets.js";
import { openLibraryAsset, searchLibraryAssets } from "./agent-tools/library-assets.js";
import { sanitizeLoomSegment } from "./atomic-fs.js";
import { collectCanvasReferencedFilePaths, normalizeCanvasRelPath } from "./canvas-context.js";
import { applyQueuedOp, LoomCanvasStore } from "./canvas-store.js";
import { isLoomVisualGalleryEnabled } from "./cloud-mirror.js";
import { LoomDesignSystemStore } from "./design-system/store.js";
import { LoomInspirationService } from "./inspiration/inspiration-service.js";
import { cleanReferenceSearchQuery } from "./inspiration/unified-reference-search.js";
import { pickLoomText, resolveLoomLocale } from "./locale-utils.js";
import type { LoomMediaSecretCipher } from "./media/config-store.js";
import { LoomMediaService } from "./media/media-service.js";
import { getLoomMediaModelsCatalog } from "./media/models.js";
import { LoomPersonalAssetStore } from "./personal-assets-store.js";
import { matchWorkflowsByIntent } from "./workflows/workflow-match.js";
import { LoomWorkflowStore } from "./workflows/workflow-store.js";

import {
  readWorkspaceBotDefaults,
  readWorkspaceBrowserProfiles,
  readWorkspaceMediaOverrides,
} from "./workspace-settings-reader.js";

export interface LoomMcpServerOptions {
  readonly dataDir: string;
  readonly spaceId?: string | undefined;
  readonly agentId?: string | undefined;
  readonly locale?: string | null | undefined;
}

export interface LoomMcpToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
}

export interface LoomMcpToolCallResult {
  readonly content: ReadonlyArray<{ readonly type: "text"; readonly text: string }>;
  readonly structuredContent?: Record<string, unknown> | undefined;
  readonly isError?: boolean | undefined;
}

export interface LoomMcpResourceDescriptor {
  readonly uri: string;
  readonly name: string;
  readonly description: string;
  readonly mimeType: string;
}

export interface LoomMcpResourceReadResult {
  readonly contents: ReadonlyArray<{
    readonly uri: string;
    readonly mimeType: string;
    readonly text: string;
  }>;
}

export interface LoomMcpPromptArgument {
  readonly name: string;
  readonly description: string;
  readonly required?: boolean | undefined;
}

export interface LoomMcpPromptDescriptor {
  readonly name: string;
  readonly description: string;
  readonly arguments?: readonly LoomMcpPromptArgument[] | undefined;
}

export interface LoomMcpPromptGetResult {
  readonly description?: string | undefined;
  readonly messages: ReadonlyArray<{
    readonly role: "user" | "assistant";
    readonly content: { readonly type: "text"; readonly text: string };
  }>;
}

export interface LoomMcpJsonRpcRequest {
  readonly jsonrpc?: string | undefined;
  readonly id?: string | number | null | undefined;
  readonly method?: string | undefined;
  readonly params?: Record<string, unknown> | undefined;
}

export interface LoomMcpJsonRpcResponse {
  readonly jsonrpc: "2.0";
  readonly id: string | number | null;
  readonly result?: unknown;
  readonly error?: { readonly code: number; readonly message: string };
}

export interface LoomMcpServer {
  listTools(): LoomMcpToolDefinition[];
  callTool(name: string, args?: Record<string, unknown>): Promise<LoomMcpToolCallResult>;
  listResources(): Promise<LoomMcpResourceDescriptor[]>;
  readResource(uri: string): Promise<LoomMcpResourceReadResult>;
  listPrompts(): LoomMcpPromptDescriptor[];
  getPrompt(name: string, args?: Record<string, string>): LoomMcpPromptGetResult;
  handleJsonRpc(request: unknown): Promise<LoomMcpJsonRpcResponse | null>;
  close(): void;
}

function createCipher(secretSeed: string): LoomMediaSecretCipher {
  const key = createHash("sha256")
    .update(secretSeed || "loom-mcp-server-key")
    .digest();
  return {
    canPersist: () => true,
    encrypt: (plaintext: string) => {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      const tag = cipher.getAuthTag();
      return Buffer.concat([iv, tag, enc]);
    },
    decrypt: (payload: Buffer) => {
      if (payload.length < 28) throw new Error("Invalid encrypted secret payload");
      const iv = payload.subarray(0, 12);
      const tag = payload.subarray(12, 28);
      const body = payload.subarray(28);
      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanStr(value: unknown, fallback = ""): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

const DESIGNPOD_MCP_TOOLS: LoomMcpToolDefinition[] = [
  // Group 1: Canvas (Active Project Only)
  {
    name: "loom_canvas_query",
    description:
      "Unified read-only active-project canvas & workspace query tool (strictly scoped to the active project): overview (cards, edges, groups, files), get_card (card detail + linked content), read_file (workspace UTF-8 file).",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["overview", "get_card", "read_file"],
          description: "Canvas query action.",
        },
        kind: { type: "string", description: "Optional card kind filter for overview." },
        query: { type: "string", description: "Optional keyword filter for overview." },
        card_id: { type: "string", description: "Target card ID for get_card." },
        design_system_id: { type: "string", description: "Canvas design-system ID for get_card." },
        path: { type: "string", description: "Workspace-relative file path for read_file." },
        include_content: { type: "boolean", description: "Include card content (default true)." },
        include_raw_state: {
          type: "boolean",
          description: "Include raw canvas state JSON on overview (default false).",
        },
        agent_id: { type: "string", description: "Target assistant agent ID." },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_canvas",
    description:
      "Unified Loom Canvas write tool (画布写文件、卡片与排序表编组). Action→key args: write_file(path,text,agent_id?); upsert_card(title,kind?,content?,file_path?,project_id?,agent_id?); group(card_ids?|rows?,group_layout?='free'|'table',group_id?,name?,project_id?,agent_id?); ungroup(group_id,project_id?,agent_id?).",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["write_file", "upsert_card", "group", "ungroup"],
          description: "Canvas write action.",
        },
        path: { type: "string", description: "Workspace-relative file path (write_file)." },
        text: { type: "string", description: "UTF-8 file content to write (write_file)." },
        title: { type: "string", description: "Card display title (upsert_card)." },
        kind: {
          type: "string",
          description: "Card kind (note, table, webpage, presentation, document).",
        },
        content: { type: "string", description: "Inline text or Markdown content (upsert_card)." },
        file_path: {
          type: "string",
          description: "Optional workspace-relative file path linked to the card.",
        },
        group_id: { type: "string", description: "Target group ID (group upsert or ungroup)." },
        name: { type: "string", description: "Group display title (group)." },
        card_ids: {
          type: "array",
          items: { type: "string" },
          description: "Member card IDs for free or table grouping.",
        },
        group_layout: {
          type: "string",
          enum: ["free", "table"],
          description:
            "Group layout mode: use 'table' for any ordered row matrix (paired deliverables, multi-option comparisons, sequential steps, before/after revisions, or shot lists).",
        },
        rows: {
          type: "array",
          items: { type: "array", items: { type: "string" } },
          description:
            "Ordered rows of card IDs for group_layout='table' (e.g. [[briefA, pageA], [briefB, pageB]]); passing an existing group_id updates rows in place.",
        },
        project_id: {
          type: "string",
          description: "Target canvas project ID (defaults to active project).",
        },
        agent_id: { type: "string", description: "Target assistant agent ID." },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  // Group 2: Personal Asset Library (assets + user-owned Design Specs)
  {
    name: "loom_library",
    description:
      "Unified Personal Asset Library & user-owned DESIGN.md tool: overview (spaces/folders/counts/custom specs), search (personal assets & custom design systems via kind='design_system'), use (stage into workspace & inspect), save (workspace file into Personal Library), get_design_system (user-owned DESIGN.md), create_folder, move_asset, update_asset, delete_asset.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "overview",
            "search",
            "use",
            "save",
            "get_design_system",
            "create_folder",
            "move_asset",
            "update_asset",
            "delete_asset",
          ],
          description: "Personal Library action.",
        },
        query: { type: "string", description: "Search keyword query." },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Filter or update tag names.",
        },
        kind: {
          type: "string",
          description:
            "Filter by asset kind (image, video, text, webpage, slides, etc., or 'design_system' for user-owned DESIGN.md specs).",
        },
        asset_id: { type: "string", description: "Target asset, folder, or custom spec ID." },
        path: { type: "string", description: "Workspace-relative file path for action='save'." },
        name: { type: "string", description: "Display or folder name." },
        description: { type: "string", description: "Asset or folder description." },
        parent_id: { type: ["string", "null"], description: "Parent folder ID (null for root)." },
        folder_id: { type: "string", description: "Optional folder ID filter (or 'root')." },
        space_id: { type: "string", description: "Optional shared space ID filter." },
        stage_to_workspace: {
          type: "boolean",
          description: "Copy the asset file into workspace on action='use' (default true).",
        },
        include_prompt: {
          type: "boolean",
          description: "Include prompt/tags/OCR on action='use' (default true).",
        },
        tone: { type: "string", enum: ["all", "light", "dark"] },
        color_hue: {
          type: "string",
          enum: ["neutral", "blue", "purple", "green", "red", "orange", "yellow"],
        },
        domain: { type: "string" },
        style: { type: "string" },
        layout: { type: "string" },
        font_style: { type: "string", enum: ["sans", "geometric", "serif"] },
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Maximum results." },
        agent_id: { type: "string", description: "Target assistant agent ID." },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  // Group 3: Media Engine
  {
    name: "loom_media",
    description:
      "Unified Loom Media Engine query tool. Action→key args: list_models(surface?:'image'|'video'|'music'|'all'); list_tasks(limit?,agent_id?).",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list_models", "list_tasks"],
          description: "Media query action.",
        },
        surface: {
          type: "string",
          enum: ["image", "video", "music", "all"],
          description: "Media modality filter (list_models).",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          description: "Maximum tasks to return (list_tasks, 1-50).",
        },
        agent_id: { type: "string", description: "Target assistant agent ID." },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  // Group 4: Workflows
  {
    name: "loom_workflow",
    description:
      "Unified Loom Workflow query tool. Action→key args: list(); get(workflow_id); match_intent(intent).",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list", "get", "match_intent"],
          description: "Workflow query action.",
        },
        workflow_id: { type: "string", description: "Workflow ID to retrieve (get)." },
        intent: {
          type: "string",
          description: "Natural-language user request or goal to match (match_intent).",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  // Group 5: Public Inspiration Center (Visual, Web, Dataviz, Slides & Official Design Systems)
  {
    name: "loom_inspiration",
    description:
      "Unified Public Inspiration Center tool (read-only): get_schema, search_gallery, similar_gallery, get_gallery_item, search_web, search_dataviz, search_slides, search_design_systems (official presets), get_design_system (official preset), and adopt_design_system (copy official spec into Personal Library).",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "get_schema",
            "search_gallery",
            "similar_gallery",
            "get_gallery_item",
            "search_web",
            "search_dataviz",
            "search_slides",
            "search_design_systems",
            "get_design_system",
            "adopt_design_system",
          ],
          description: "Public Inspiration action.",
        },
        q: { type: "string", description: "Search keyword." },
        query: { type: "string", description: "Alias keyword for search_design_systems." },
        mode: { type: "string", enum: ["gallery", "ai_reference", "search", "anchor_set"] },
        seed_id: {
          type: "string",
          description: "Seed visual gallery item ID for similar_gallery.",
        },
        item_id: { type: "string", description: "Item ID for get_gallery_item." },
        asset_id: { type: "string", description: "Official design system ID." },
        name: { type: "string", description: "Optional name when adopting an official spec." },
        search_id: { type: "string", description: "Optional searchId for telemetry linkage." },
        domain: { type: "string", description: "Visual domain or design system industry filter." },
        purpose: { type: "string" },
        style: { type: "string" },
        aspect: { type: "string" },
        tone: { type: "string", enum: ["all", "light", "dark"] },
        hue: { type: "string" },
        color_hue: {
          type: "string",
          enum: ["neutral", "blue", "purple", "green", "red", "orange", "yellow"],
        },
        layout: { type: "string" },
        font_style: { type: "string", enum: ["sans", "geometric", "serif"] },
        density: { type: "string" },
        skeleton: { type: "string" },
        has_text: { type: "string", enum: ["all", "yes", "no"] },
        angle: { type: "string" },
        exclude_words: { type: "array", items: { type: "string" } },
        colors: {
          type: "array",
          items: {
            type: "object",
            properties: { hex: { type: "string" }, pct: { type: "number" } },
            required: ["hex"],
          },
        },
        mix_alpha: { type: "number" },
        same_domain: { type: "boolean" },
        platform: { type: "string", enum: ["all", "web", "mobile"] },
        web_scope: { type: "string", enum: ["all", "full-site", "section", "b-end"] },
        industry: { type: "string" },
        category: { type: "string" },
        scope: { type: "string", enum: ["all", "full-site", "module"] },
        carrier: { type: "string", enum: ["all", "live-page", "screenshot"] },
        sort: { type: "string", enum: ["latest", "random"] },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
];

export function createLoomMcpServer(options: LoomMcpServerOptions): LoomMcpServer {
  const locale = options.locale ? resolveLoomLocale(options.locale) : "en";
  const dataRoot = resolve(options.dataDir);
  const workspacesRoot = resolve(dataRoot, "loom-workspaces");
  const engineDataRoot = resolve(dataRoot, "loom-engine");
  mkdirSync(workspacesRoot, { recursive: true });
  mkdirSync(engineDataRoot, { recursive: true });

  const defaultSpaceKey = sanitizeLoomSegment(options.spaceId || "default") || "default";
  const defaultAgentKey = sanitizeLoomSegment(options.agentId || "default") || "default";

  const canvasStore = new LoomCanvasStore((compositeKey: string) => {
    const sep = compositeKey.indexOf("::");
    if (sep <= 0) return null;
    const sp = sanitizeLoomSegment(compositeKey.slice(0, sep));
    const ag = sanitizeLoomSegment(compositeKey.slice(sep + 2));
    if (!sp || !ag) return null;
    const dir = join(workspacesRoot, sp, ag);
    mkdirSync(dir, { recursive: true });
    return dir;
  });

  const cipher = createCipher(process.env.DESIGNPOD_ENCRYPTION_KEY ?? "");
  const mediaService = new LoomMediaService(engineDataRoot, cipher, canvasStore);
  let mediaInitPromise: Promise<void> | null = null;
  const ensureMediaReady = () => {
    if (!mediaInitPromise) mediaInitPromise = mediaService.init().catch(() => undefined);
    return mediaInitPromise;
  };

  let assetStore: LoomPersonalAssetStore | null = null;
  const getAssetStore = () => {
    if (!assetStore) {
      assetStore = new LoomPersonalAssetStore(
        join(engineDataRoot, "personal-assets", defaultSpaceKey),
      );
    }
    return assetStore;
  };

  let workflowStore: LoomWorkflowStore | null = null;
  const getWorkflowStore = () => {
    if (!workflowStore) {
      workflowStore = new LoomWorkflowStore(join(engineDataRoot, "workflows", defaultSpaceKey), {
        recoverOnOpen: false,
      });
    }
    return workflowStore;
  };

  let designSystemStore: LoomDesignSystemStore | null = null;
  const getDesignSystemStore = () => {
    if (!designSystemStore) {
      designSystemStore = new LoomDesignSystemStore(
        join(engineDataRoot, "design-systems", defaultSpaceKey),
      );
    }
    return designSystemStore;
  };

  let inspirationService: LoomInspirationService | null = null;
  const getInspiration = () => {
    if (!inspirationService) {
      const repoResourcesDir = resolve(import.meta.dirname, "../../../resources");
      const cwdResourcesDir = resolve(process.cwd(), "resources");
      const resourcesDir = existsSync(join(repoResourcesDir, "inspiration"))
        ? repoResourcesDir
        : existsSync(join(cwdResourcesDir, "inspiration"))
          ? cwdResourcesDir
          : repoResourcesDir;
      inspirationService = new LoomInspirationService(engineDataRoot, { resourcesDir });
    }
    return inspirationService;
  };

  const compositeKeyFor = (rawAgentId: unknown): string => {
    const ag = sanitizeLoomSegment(cleanStr(rawAgentId, defaultAgentKey)) || defaultAgentKey;
    return `${defaultSpaceKey}::${ag}`;
  };

  const okResult = (payload: unknown): LoomMcpToolCallResult => ({
    content: [{ type: "text", text: JSON.stringify(payload) }],
    ...(isRecord(payload) ? { structuredContent: payload } : {}),
  });

  const errResult = (message: string): LoomMcpToolCallResult => ({
    isError: true,
    content: [{ type: "text", text: JSON.stringify({ ok: false, error: message }) }],
  });

  async function callTool(
    name: string,
    rawArgs: Record<string, unknown> = {},
  ): Promise<LoomMcpToolCallResult> {
    const args = isRecord(rawArgs) ? rawArgs : {};
    try {
      switch (name) {
        case "loom_canvas_query": {
          const action = cleanStr(args.action);
          if (!action) return errResult("action is required for loom_canvas_query.");
          const key = compositeKeyFor(args.agent_id);
          if (action === "read_file") {
            const path = cleanStr(args.path);
            if (!path) return errResult("path is required for action='read_file'.");
            const file = await canvasStore.readTextFile(key, path, locale);
            return okResult({ ok: true, action, path, content: file.content, size: file.size });
          }
          // Strictly scoped to the active project canvas
          const list = await canvasStore.listProjects(key, locale);
          const projectId = list.activeProjectId;
          const [snapshot, files] = await Promise.all([
            canvasStore.getCanvasState(key, projectId, locale),
            canvasStore.listFiles(key).catch(() => []),
          ]);
          const state: Record<string, unknown> = isRecord(snapshot.state) ? snapshot.state : {};
          const basicNodes: Record<string, unknown>[] = Array.isArray(state.workbenchBasicNodes)
            ? (state.workbenchBasicNodes as unknown[]).filter(isRecord)
            : [];
          const imageNodes: Record<string, unknown>[] = Array.isArray(state.workbenchImages)
            ? (state.workbenchImages as unknown[]).filter(isRecord)
            : [];
          if (action === "overview") {
            const kindFilter = cleanStr(args.kind).toLowerCase();
            const queryNeedle = cleanStr(args.query).toLowerCase();
            const cards = [
              ...basicNodes.map((n) => ({
                id: cleanStr(n.id),
                kind: cleanStr(n.kind, "card"),
                title: cleanStr(n.title) || cleanStr(n.id),
                ...(cleanStr(n.projectFilePath) || cleanStr(n.filePath)
                  ? { filePath: cleanStr(n.projectFilePath) || cleanStr(n.filePath) }
                  : {}),
              })),
              ...imageNodes.map((img) => {
                const imgPath =
                  cleanStr(img.imageFilePath) ||
                  cleanStr(img.filePath) ||
                  cleanStr(img.path) ||
                  cleanStr(img.src);
                return {
                  id: cleanStr(img.id),
                  kind: "image",
                  title:
                    cleanStr(img.title) ||
                    cleanStr(img.name) ||
                    cleanStr(img.caption) ||
                    cleanStr(img.id),
                  ...(imgPath ? { filePath: imgPath } : {}),
                };
              }),
            ].filter((c) => {
              if (!c.id) return false;
              if (kindFilter && kindFilter !== "all" && c.kind !== kindFilter) return false;
              if (
                queryNeedle &&
                !`${c.id} ${c.title} ${c.filePath ?? ""}`.toLowerCase().includes(queryNeedle)
              ) {
                return false;
              }
              return true;
            });
            const orgGroups: Record<string, unknown>[] = Array.isArray(
              state.workbenchOrganizationGroups,
            )
              ? (state.workbenchOrganizationGroups as unknown[]).filter(isRecord)
              : [];
            const groups = orgGroups
              .map((g) => {
                const id = cleanStr(g.id);
                const name = cleanStr(g.name);
                const layoutMode = cleanStr(g.layoutMode) === "table" ? "table" : "free";
                const memberIds = Array.isArray(g.memberIds)
                  ? g.memberIds.filter(
                      (item): item is string => typeof item === "string" && Boolean(item),
                    )
                  : [];
                const rows = Array.isArray(g.rows)
                  ? g.rows
                      .map((row, idx) => {
                        if (!isRecord(row)) return null;
                        const ids = Array.isArray(row.memberIds)
                          ? row.memberIds.filter(
                              (item): item is string => typeof item === "string" && Boolean(item),
                            )
                          : [];
                        return { id: cleanStr(row.id) || `row-${idx + 1}`, memberIds: ids };
                      })
                      .filter((row): row is { id: string; memberIds: string[] } => Boolean(row))
                  : undefined;
                return {
                  id,
                  name,
                  layoutMode,
                  memberIds,
                  ...(rows && rows.length > 0 ? { rows } : {}),
                };
              })
              .filter((g) => Boolean(g.id));
            const referencedPaths = collectCanvasReferencedFilePaths(state);
            const projectFiles = files.filter((entry) =>
              referencedPaths.has(normalizeCanvasRelPath(entry.path)),
            );
            return okResult({
              ok: true,
              action,
              projectId,
              revision: snapshot.revision,
              cards,
              groups,
              files: projectFiles.slice(0, 100),
              ...(args.include_raw_state === true ? { state: snapshot.state } : {}),
            });
          }
          if (action === "get_card") {
            const cardId = cleanStr(args.card_id);
            const dsId = cleanStr(args.design_system_id);
            if (!cardId && !dsId) {
              return errResult("card_id or design_system_id is required for action='get_card'.");
            }
            const includeContent = args.include_content !== false;
            const matchedBasic = basicNodes.find((n) => {
              const nid = cleanStr(n.id);
              const nodeDsId = cleanStr(n.designSystemId);
              return (cardId && nid === cardId) || (dsId && (nodeDsId === dsId || nid === dsId));
            });
            if (matchedBasic) {
              const filePath =
                cleanStr(matchedBasic.projectFilePath) || cleanStr(matchedBasic.filePath);
              let content = typeof matchedBasic.text === "string" ? matchedBasic.text : undefined;
              if (includeContent && filePath) {
                try {
                  content = (await canvasStore.readTextFile(key, filePath, locale)).content;
                } catch {
                  // Fallback to inline text
                }
              }
              return okResult({
                ok: true,
                action,
                projectId,
                revision: snapshot.revision,
                card: {
                  id: cleanStr(matchedBasic.id),
                  kind: cleanStr(matchedBasic.kind, "card"),
                  title: cleanStr(matchedBasic.title) || cleanStr(matchedBasic.id),
                  ...(filePath ? { filePath } : {}),
                  ...(includeContent && content !== undefined ? { content } : {}),
                },
              });
            }
            const matchedImg = cardId
              ? imageNodes.find((img) => cleanStr(img.id) === cardId)
              : undefined;
            if (matchedImg) {
              const imgPath =
                cleanStr(matchedImg.imageFilePath) ||
                cleanStr(matchedImg.filePath) ||
                cleanStr(matchedImg.path) ||
                cleanStr(matchedImg.src);
              return okResult({
                ok: true,
                action,
                projectId,
                revision: snapshot.revision,
                card: {
                  id: cleanStr(matchedImg.id),
                  kind: "image",
                  title:
                    cleanStr(matchedImg.title) ||
                    cleanStr(matchedImg.name) ||
                    cleanStr(matchedImg.caption) ||
                    cleanStr(matchedImg.id),
                  ...(imgPath ? { filePath: imgPath } : {}),
                  ...(cleanStr(matchedImg.prompt) ? { prompt: cleanStr(matchedImg.prompt) } : {}),
                },
              });
            }
            return errResult(`Canvas card not found (${cardId || dsId}) in active project.`);
          }
          return errResult(`Unsupported loom_canvas_query action: ${action}`);
        }
        case "loom_canvas": {
          const action = cleanStr(args.action);
          if (!action)
            return errResult("action is required for loom_canvas (write_file | upsert_card).");
          if (action === "write_file") {
            const path = cleanStr(args.path) || cleanStr(args.file_path);
            if (!path) return errResult("path is required for loom_canvas(action='write_file').");
            const text =
              typeof args.text === "string"
                ? args.text
                : typeof args.content === "string"
                  ? args.content
                  : "";
            const saved = await canvasStore.writeFile({
              agentId: compositeKeyFor(args.agent_id),
              path,
              text,
            });
            return okResult({ ok: true, action: "write_file", file: saved });
          }
          if (action === "upsert_card") {
            const title = cleanStr(args.title);
            if (!title)
              return errResult("title is required for loom_canvas(action='upsert_card').");
            const key = compositeKeyFor(args.agent_id);
            const list = await canvasStore.listProjects(key, locale);
            const projectId = cleanStr(args.project_id, list.activeProjectId);
            const snap = await canvasStore.getCanvasState(key, projectId, locale);
            const base = (snap.state ?? {}) as LoomCanvasRecord;
            const kind = cleanStr(args.kind, "note");
            const filePath = cleanStr(args.file_path);
            const content = typeof args.content === "string" ? args.content : "";
            const op: LoomCanvasRecord =
              kind === "table"
                ? {
                    type: "add-table",
                    title,
                    ...(content ? { text: content } : {}),
                    ...(filePath ? { file: filePath } : {}),
                  }
                : kind === "webpage" || kind === "presentation"
                  ? {
                      type: "add-page",
                      format: kind === "presentation" ? "presentation" : "html",
                      title,
                      ...(filePath ? { file: filePath } : {}),
                      ...(content ? { text: content } : {}),
                    }
                  : {
                      type: "add-text",
                      title,
                      text: content,
                      ...(filePath ? { file: filePath } : {}),
                    };
            const nextState = applyQueuedOp(base, op, locale);
            if (!nextState) return errResult(`Failed to place card of kind "${kind}".`);
            const patched = await canvasStore.patchCanvasState({
              agentId: key,
              projectId,
              changes: nextState,
              base,
              expectedRevision: snap.revision,
              locale,
            });
            const touched = nextState.loomLastAiEdit as { nodeIds?: string[] } | undefined;
            return okResult({
              ok: true,
              action: "upsert_card",
              projectId,
              revision: patched.revision,
              nodeId: touched?.nodeIds?.[0] ?? null,
            });
          }
          if (action === "group") {
            const rawRows = Array.isArray(args.rows)
              ? args.rows
                  .filter((row): row is unknown[] => Array.isArray(row))
                  .map((row) =>
                    row.filter(
                      (id): id is string => typeof id === "string" && id.trim().length > 0,
                    ),
                  )
                  .filter((row) => row.length > 0)
              : undefined;
            const rawCardIds = Array.isArray(args.card_ids)
              ? args.card_ids.filter(
                  (id): id is string => typeof id === "string" && id.trim().length > 0,
                )
              : undefined;
            const memberIds =
              rawCardIds && rawCardIds.length > 0
                ? rawCardIds
                : rawRows
                  ? [...new Set(rawRows.flat())]
                  : [];
            if (memberIds.length === 0) {
              return errResult("card_ids or rows is required for loom_canvas(action='group').");
            }
            const key = compositeKeyFor(args.agent_id);
            const list = await canvasStore.listProjects(key, locale);
            const projectId = cleanStr(args.project_id, list.activeProjectId);
            const snap = await canvasStore.getCanvasState(key, projectId, locale);
            const base = (snap.state ?? {}) as LoomCanvasRecord;
            const groupLayout =
              cleanStr(args.group_layout) === "table" || (rawRows && rawRows.length > 0)
                ? "table"
                : undefined;
            const op: LoomCanvasRecord = {
              type: "group",
              ...(cleanStr(args.group_id) ? { id: cleanStr(args.group_id) } : {}),
              ...(cleanStr(args.name) ? { name: cleanStr(args.name) } : {}),
              ...(groupLayout ? { layoutMode: groupLayout } : {}),
              ...(rawRows ? { rows: rawRows } : {}),
              memberIds,
            };
            const nextState = applyQueuedOp(base, op, locale);
            if (!nextState) return errResult("Failed to create or update group on canvas.");
            const patched = await canvasStore.patchCanvasState({
              agentId: key,
              projectId,
              changes: nextState,
              base,
              expectedRevision: snap.revision,
              locale,
            });
            const orgGroups = Array.isArray(nextState.workbenchOrganizationGroups)
              ? (nextState.workbenchOrganizationGroups as Record<string, unknown>[])
              : [];
            const savedGroup = orgGroups.at(-1);
            return okResult({
              ok: true,
              action: "group",
              projectId,
              revision: patched.revision,
              groupId: savedGroup ? cleanStr(savedGroup.id) : null,
              layoutMode: groupLayout ?? "free",
            });
          }
          if (action === "ungroup") {
            const groupId = cleanStr(args.group_id);
            if (!groupId) {
              return errResult("group_id is required for loom_canvas(action='ungroup').");
            }
            const key = compositeKeyFor(args.agent_id);
            const list = await canvasStore.listProjects(key, locale);
            const projectId = cleanStr(args.project_id, list.activeProjectId);
            const snap = await canvasStore.getCanvasState(key, projectId, locale);
            const base = (snap.state ?? {}) as LoomCanvasRecord;
            const nextState = applyQueuedOp(base, { type: "ungroup", id: groupId }, locale);
            if (!nextState) return errResult(`Group not found (${groupId}).`);
            const patched = await canvasStore.patchCanvasState({
              agentId: key,
              projectId,
              changes: nextState,
              base,
              expectedRevision: snap.revision,
              locale,
            });
            return okResult({
              ok: true,
              action: "ungroup",
              projectId,
              revision: patched.revision,
              groupId,
            });
          }
          return errResult(`Unsupported loom_canvas action: ${action}`);
        }
        case "loom_library": {
          const action = cleanStr(args.action);
          if (!action) return errResult("action is required for loom_library.");
          const store = getAssetStore();
          const dsStore = getDesignSystemStore();
          if (action === "overview") {
            const spaceFilter = cleanStr(args.space_id);
            const spaces = store.listSpaces();
            const active = store.list().filter((item) => !item.deletedAt);
            const scoped = spaceFilter ? active.filter((i) => i.spaceId === spaceFilter) : active;
            const countsByKind: Record<string, number> = {};
            for (const item of scoped) {
              if (item.kind !== "folder") {
                countsByKind[item.kind] = (countsByKind[item.kind] ?? 0) + 1;
              }
            }
            const customSpecs = dsStore
              .list()
              .assets.filter((item) => !item.isPreset)
              .map((item) => ({ id: item.id, name: item.name, tags: [...item.tags] }));
            if (customSpecs.length > 0) countsByKind.design_system = customSpecs.length;
            return okResult({
              ok: true,
              action,
              spaces,
              folders: scoped
                .filter((i) => i.kind === "folder")
                .map((f) => ({ id: f.id, name: f.name, parentId: f.parentId, spaceId: f.spaceId })),
              countsByKind,
              totalAssets: scoped.filter((i) => i.kind !== "folder").length,
              customDesignSystems: customSpecs,
            });
          }
          if (action === "search") {
            if (cleanStr(args.kind) === "design_system") {
              const customOnly = dsStore.listPersonal("all").filter((item) => !item.isPreset);
              const query = cleanStr(args.query);
              const toneRaw = cleanStr(args.tone);
              const tone: DesignSystemTone =
                toneRaw === "light" || toneRaw === "dark" ? toneRaw : "all";
              const hueRaw = cleanStr(args.color_hue);
              const colorHue: DesignSystemColorHue =
                hueRaw === "neutral" ||
                hueRaw === "blue" ||
                hueRaw === "purple" ||
                hueRaw === "green" ||
                hueRaw === "red" ||
                hueRaw === "orange" ||
                hueRaw === "yellow"
                  ? hueRaw
                  : "";
              const fontRaw = cleanStr(args.font_style);
              const fontStyle: DesignSystemFontStyle =
                fontRaw === "sans" || fontRaw === "geometric" || fontRaw === "serif" ? fontRaw : "";
              const filters = {
                ...EMPTY_DESIGN_SYSTEM_FILTERS,
                tone,
                colorHue,
                domain: cleanStr(args.domain),
                style: cleanStr(args.style),
                layout: cleanStr(args.layout),
                fontStyle,
              };
              const limit =
                typeof args.limit === "number" && Number.isFinite(args.limit)
                  ? Math.max(1, Math.min(50, Math.round(args.limit)))
                  : 20;
              const filtered = customOnly.filter((item) =>
                matchesDesignSystemFilters(item, filters, query),
              );
              return okResult({
                ok: true,
                action,
                kind: "design_system",
                total: customOnly.length,
                matched: filtered.length,
                designSystems: filtered.slice(0, limit),
              });
            }
            const result = await searchLibraryAssets(
              compositeKeyFor(args.agent_id),
              {
                ...(typeof args.query === "string" ? { query: args.query } : {}),
                ...(Array.isArray(args.tags)
                  ? { tags: args.tags.filter((t): t is string => typeof t === "string") }
                  : {}),
                ...(typeof args.kind === "string"
                  ? { kind: args.kind as SearchableLibraryAssetKind }
                  : {}),
                ...(cleanStr(args.folder_id) ? { folder_id: cleanStr(args.folder_id) } : {}),
                ...(cleanStr(args.space_id) ? { space_id: cleanStr(args.space_id) } : {}),
                ...(typeof args.limit === "number" ? { limit: args.limit } : {}),
              },
              {
                listAssets: () => store.list(),
                workflows: () => null,
              },
            );
            return okResult({ ok: true, action, ...result });
          }
          if (action === "use") {
            const assetId = cleanStr(args.asset_id);
            if (!assetId) return errResult("asset_id is required.");
            const key = compositeKeyFor(args.agent_id);
            const opened = await openLibraryAsset(
              key,
              {
                asset_id: assetId,
                ...(typeof args.stage_to_workspace === "boolean"
                  ? { stage_to_workspace: args.stage_to_workspace }
                  : {}),
                ...(typeof args.include_prompt === "boolean"
                  ? { include_prompt: args.include_prompt }
                  : {}),
              },
              {
                readAsset: (id) => store.read(id),
                useInWorkspace: async ({ assetId: id }) => {
                  const used = await store.useInWorkspace(canvasStore, {
                    assetId: id,
                    agentId: key,
                  });
                  const asset = store.read(id);
                  const latest = asset.versions.at(-1);
                  return {
                    stagedPath: used.file.path,
                    mime: latest?.mime ?? "application/octet-stream",
                    filename: latest?.filename ?? asset.name,
                  };
                },
              },
            );
            return okResult({ ok: true, action, ...opened });
          }
          if (action === "save") {
            const path = cleanStr(args.path);
            if (!path) return errResult("path is required.");
            const saved = await store.saveFromWorkspaceFile(
              canvasStore,
              {
                agentId: compositeKeyFor(args.agent_id),
                path,
                ...(cleanStr(args.name) ? { name: cleanStr(args.name) } : {}),
                ...(cleanStr(args.space_id) ? { spaceId: cleanStr(args.space_id) } : {}),
              },
              locale,
            );
            const desc = typeof args.description === "string" ? args.description : undefined;
            const tags = Array.isArray(args.tags)
              ? args.tags.filter((t): t is string => typeof t === "string")
              : undefined;
            const parentId = cleanStr(args.parent_id);
            const finalAsset =
              desc !== undefined || (tags && tags.length > 0) || parentId
                ? store.patch(
                    saved.id,
                    {
                      ...(desc !== undefined ? { description: desc } : {}),
                      ...(tags && tags.length > 0 ? { tags } : {}),
                      ...(parentId ? { parentId } : {}),
                    },
                    locale,
                  )
                : saved;
            return okResult({
              ok: true,
              action,
              asset: { id: finalAsset.id, name: finalAsset.name, kind: finalAsset.kind },
            });
          }
          if (action === "get_design_system") {
            const assetId = cleanStr(args.asset_id);
            if (!assetId) return errResult("asset_id is required.");
            const asset = await dsStore.getWithMirror(assetId);
            if (!asset) return errResult(`Design system not found: ${assetId}`);
            if (asset.isPreset) {
              return errResult(
                `Design system '${assetId}' is an official preset in Public Inspiration. Call loom_inspiration(action="get_design_system", asset_id="${assetId}") instead.`,
              );
            }
            return okResult({ ok: true, action, asset });
          }
          if (action === "create_folder") {
            const name = cleanStr(args.name);
            if (!name) return errResult("name is required for create_folder.");
            const created = store.create({
              kind: "folder",
              name,
              parentId: cleanStr(args.parent_id) || null,
              ...(cleanStr(args.space_id) ? { spaceId: cleanStr(args.space_id) } : {}),
              ...(cleanStr(args.description) ? { description: cleanStr(args.description) } : {}),
            });
            return okResult({ ok: true, action, folder: created });
          }
          if (action === "move_asset") {
            const assetId = cleanStr(args.asset_id);
            if (!assetId) return errResult("asset_id is required for move_asset.");
            const updated = store.patch(assetId, {
              ...(Object.hasOwn(args, "parent_id")
                ? {
                    parentId:
                      typeof args.parent_id === "string" && args.parent_id.trim()
                        ? args.parent_id.trim()
                        : null,
                  }
                : {}),
              ...(cleanStr(args.space_id) ? { spaceId: cleanStr(args.space_id) } : {}),
            });
            return okResult({ ok: true, action, asset: updated });
          }
          if (action === "update_asset") {
            const assetId = cleanStr(args.asset_id);
            if (!assetId) return errResult("asset_id is required for update_asset.");
            const updated = store.patch(assetId, {
              ...(cleanStr(args.name) ? { name: cleanStr(args.name) } : {}),
              ...(typeof args.description === "string" ? { description: args.description } : {}),
              ...(Array.isArray(args.tags)
                ? { tags: args.tags.filter((t): t is string => typeof t === "string") }
                : {}),
            });
            return okResult({ ok: true, action, asset: updated });
          }
          if (action === "delete_asset") {
            const assetId = cleanStr(args.asset_id);
            if (!assetId) return errResult("asset_id is required for delete_asset.");
            const removedIds = store.remove([assetId]);
            return okResult({ ok: true, action, deleted: true, removedIds });
          }
          return errResult(`Unsupported loom_library action: ${action}`);
        }
        case "loom_media": {
          const action = cleanStr(args.action);
          if (!action)
            return errResult("action is required for loom_media (list_models | list_tasks).");
          if (action === "list_models") {
            await ensureMediaReady();
            const [catalog, config] = await Promise.all([
              Promise.resolve(getLoomMediaModelsCatalog()),
              mediaService.getConfig(),
            ]);
            const surface = cleanStr(args.surface, "all");
            const isReady = (providerId: string) => isLoomMediaProviderReady(config, providerId);
            return okResult({
              ok: true,
              action: "list_models",
              defaultImageModel: config.defaultImageModel ?? null,
              defaultVideoModel: config.defaultVideoModel ?? null,
              defaultMusicModel: config.defaultMusicModel ?? null,
              imageModels:
                surface === "all" || surface === "image"
                  ? catalog.image
                      .filter((m) => isReady(m.provider))
                      .map((m) => ({ id: m.id, label: m.label, provider: m.provider }))
                  : [],
              videoModels:
                surface === "all" || surface === "video"
                  ? catalog.video
                      .filter((m) => isReady(m.provider))
                      .map((m) => ({ id: m.id, label: m.label, provider: m.provider }))
                  : [],
              musicModels:
                surface === "all" || surface === "music"
                  ? (catalog.music ?? [])
                      .filter((m) => isReady(m.provider))
                      .map((m) => ({ id: m.id, label: m.label, provider: m.provider }))
                  : [],
            });
          }
          if (action === "list_tasks") {
            await ensureMediaReady();
            const listed = await mediaService.listTasks({
              agentId: compositeKeyFor(args.agent_id),
              includeDone: true,
            });
            const limit =
              typeof args.limit === "number" && Number.isFinite(args.limit)
                ? Math.max(1, Math.min(50, Math.trunc(args.limit)))
                : 20;
            return okResult({
              ok: true,
              action: "list_tasks",
              total: listed.tasks.length,
              tasks: listed.tasks.slice(0, limit),
            });
          }
          return errResult(`Unsupported loom_media action: ${action}`);
        }
        case "loom_workflow": {
          const action = cleanStr(args.action);
          if (!action)
            return errResult("action is required for loom_workflow (list | get | match_intent).");
          if (action === "list") {
            const workflows = getWorkflowStore()
              .list(locale)
              .map((wf) => ({
                id: wf.id,
                name: wf.name,
                description: wf.description,
                nodeCount: wf.nodes.length,
                edgeCount: wf.edges.length,
              }));
            return okResult({ ok: true, action: "list", workflows });
          }
          if (action === "get") {
            const wfId = cleanStr(args.workflow_id);
            if (!wfId) return errResult("workflow_id is required for loom_workflow(action='get').");
            const wf = getWorkflowStore().get(wfId, locale);
            if (!wf) return errResult(`Workflow not found: ${wfId}`);
            return okResult({ ok: true, action: "get", workflow: wf });
          }
          if (action === "match_intent") {
            const intent = cleanStr(args.intent);
            if (!intent)
              return errResult("intent is required for loom_workflow(action='match_intent').");
            const matches = matchWorkflowsByIntent(getWorkflowStore().list(locale), intent);
            return okResult({ ok: true, action: "match_intent", intent, matches });
          }
          return errResult(`Unsupported loom_workflow action: ${action}`);
        }
        case "loom_inspiration": {
          const action = cleanStr(args.action);
          if (!action) return errResult("action is required for loom_inspiration.");
          if (action === "get_schema") {
            const schema = await getInspiration().getInspirationSchemaAsync();
            const cloudDsChannel = schema.channels.find((ch) => ch.id === "design_systems");
            const officialDsCount =
              cloudDsChannel?.total ??
              getDesignSystemStore()
                .list()
                .assets.filter((item) => item.isPreset).length;
            return okResult({
              ok: true,
              action,
              ...schema,
              design_systems: { officialCount: officialDsCount },
            });
          }
          if (action === "search_design_systems") {
            const query = cleanStr(args.query) || cleanStr(args.q);
            const toneRaw = cleanStr(args.tone);
            const tone: DesignSystemTone =
              toneRaw === "light" || toneRaw === "dark" ? toneRaw : "all";
            const hueRaw = cleanStr(args.color_hue);
            const colorHue: DesignSystemColorHue =
              hueRaw === "neutral" ||
              hueRaw === "blue" ||
              hueRaw === "purple" ||
              hueRaw === "green" ||
              hueRaw === "red" ||
              hueRaw === "orange" ||
              hueRaw === "yellow"
                ? hueRaw
                : "";
            const fontRaw = cleanStr(args.font_style);
            const fontStyle: DesignSystemFontStyle =
              fontRaw === "sans" || fontRaw === "geometric" || fontRaw === "serif" ? fontRaw : "";
            const limit =
              typeof args.limit === "number" && Number.isFinite(args.limit)
                ? Math.max(1, Math.min(50, Math.round(args.limit)))
                : 20;
            const marketRes = await getDesignSystemStore().searchMarket({
              ...(query ? { q: query } : {}),
              tone,
              ...(colorHue ? { colorHue } : {}),
              ...(cleanStr(args.domain) ? { domain: cleanStr(args.domain) } : {}),
              ...(cleanStr(args.style) ? { style: cleanStr(args.style) } : {}),
              ...(cleanStr(args.layout) ? { layout: cleanStr(args.layout) } : {}),
              ...(fontStyle ? { fontStyle } : {}),
              limit,
              includeCounts: false,
            });
            return okResult({
              ok: true,
              action,
              total: marketRes.catalogTotal,
              matched: marketRes.total,
              assets: marketRes.items,
            });
          }
          if (action === "get_design_system") {
            const assetId = cleanStr(args.asset_id) || cleanStr(args.item_id);
            if (!assetId) return errResult("asset_id is required.");
            const asset = await getDesignSystemStore().getWithMirror(assetId);
            if (!asset) return errResult(`Official design system not found: ${assetId}`);
            if (!asset.isPreset) {
              return errResult(
                `Design system '${assetId}' is user-owned in Personal Library. Call loom_library(action="get_design_system", asset_id="${assetId}") instead.`,
              );
            }
            return okResult({ ok: true, action, asset });
          }
          if (action === "adopt_design_system") {
            const assetId = cleanStr(args.asset_id) || cleanStr(args.item_id);
            if (!assetId) return errResult("asset_id is required.");
            const dsStore = getDesignSystemStore();
            const detail = await dsStore.getWithMirror(assetId);
            if (!detail) return errResult(`Official design system not found: ${assetId}`);
            if (!detail.isPreset) {
              return okResult({ ok: true, action, alreadyInLibrary: true, asset: detail });
            }
            const adopted = dsStore.importMarkdown({
              name: cleanStr(args.name) || detail.name,
              markdown: detail.markdown,
              source: detail.source,
              ...(detail.liveUrl ? { liveUrl: detail.liveUrl } : {}),
              tags: [
                ...new Set([
                  ...detail.tags.filter(
                    (tag) =>
                      !["官方精选", "官方预置", "Official Pick", "Official Preset"].includes(tag),
                  ),
                  pickLoomText(locale, "来自灵感库", "From Inspiration"),
                ]),
              ],
              ...(detail.coverImageUrl ? { coverImageUrl: detail.coverImageUrl } : {}),
              ...(detail.brandIconUrl ? { brandIconUrl: detail.brandIconUrl } : {}),
            });
            return okResult({ ok: true, action, adoptedFromId: detail.id, asset: adopted });
          }
          if (action === "search_gallery") {
            if (!isLoomVisualGalleryEnabled()) {
              return errResult(
                "Visual gallery is disabled in this environment. Use search_web or search_design_systems instead.",
              );
            }
            const modeRaw = cleanStr(args.mode);
            const hasTextRaw = cleanStr(args.has_text);
            const excludeWords = Array.isArray(args.exclude_words)
              ? args.exclude_words.filter(
                  (w): w is string => typeof w === "string" && w.trim().length > 0,
                )
              : undefined;
            const colors = Array.isArray(args.colors)
              ? args.colors
                  .filter(
                    (c): c is { hex: string; pct?: number } =>
                      typeof c === "object" &&
                      c !== null &&
                      typeof (c as { hex?: unknown }).hex === "string",
                  )
                  .map((c) => ({
                    hex: c.hex,
                    ...(typeof c.pct === "number" ? { pct: c.pct } : {}),
                  }))
              : undefined;
            const res = await getInspiration().searchGallery({
              mode: modeRaw === "gallery" ? "gallery" : "ai_reference",
              ...(cleanStr(args.q) ? { q: cleanStr(args.q) } : {}),
              ...(cleanStr(args.domain) ? { domain: cleanStr(args.domain) } : {}),
              ...(cleanStr(args.purpose) ? { purpose: cleanStr(args.purpose) } : {}),
              ...(cleanStr(args.style) ? { style: cleanStr(args.style) } : {}),
              ...(cleanStr(args.aspect) ? { aspect: cleanStr(args.aspect) } : {}),
              ...(cleanStr(args.tone) ? { tone: cleanStr(args.tone) } : {}),
              ...(cleanStr(args.hue) ? { hue: cleanStr(args.hue) } : {}),
              ...(cleanStr(args.density) ? { density: cleanStr(args.density) } : {}),
              ...(cleanStr(args.skeleton) ? { skeleton: cleanStr(args.skeleton) } : {}),
              ...(hasTextRaw === "all" || hasTextRaw === "yes" || hasTextRaw === "no"
                ? { hasText: hasTextRaw }
                : {}),
              ...(cleanStr(args.angle) ? { angle: cleanStr(args.angle) } : {}),
              ...(excludeWords?.length ? { excludeWords } : {}),
              ...(colors?.length ? { colors } : {}),
              ...(typeof args.limit === "number" ? { limit: args.limit } : {}),
            });
            return okResult({ ok: true, action, ...res });
          }
          if (action === "similar_gallery") {
            if (!isLoomVisualGalleryEnabled()) {
              return errResult("Visual gallery is disabled in this environment.");
            }
            const seedId = cleanStr(args.seed_id) || cleanStr(args.item_id);
            if (!seedId) return errResult("seed_id is required.");
            const excludeWords = Array.isArray(args.exclude_words)
              ? args.exclude_words.filter(
                  (w): w is string => typeof w === "string" && w.trim().length > 0,
                )
              : undefined;
            const res = await getInspiration().getSimilarGallery({
              seedId,
              ...(cleanStr(args.q) ? { q: cleanStr(args.q) } : {}),
              ...(typeof args.mix_alpha === "number" ? { mixAlpha: args.mix_alpha } : {}),
              ...(typeof args.same_domain === "boolean" ? { sameDomain: args.same_domain } : {}),
              ...(excludeWords?.length ? { excludeWords } : {}),
              ...(cleanStr(args.search_id) ? { searchId: cleanStr(args.search_id) } : {}),
              ...(typeof args.limit === "number" ? { limit: args.limit } : {}),
            });
            return okResult({ ok: true, action, ...res });
          }
          if (action === "get_gallery_item") {
            if (!isLoomVisualGalleryEnabled()) {
              return errResult("Visual gallery is disabled in this environment.");
            }
            const itemId = cleanStr(args.item_id);
            if (!itemId) return errResult("item_id is required.");
            const item = await getInspiration().getGalleryItemAsync(
              itemId,
              cleanStr(args.search_id) || undefined,
            );
            if (!item) return errResult(`Visual inspiration item not found: ${itemId}`);
            return okResult({ ok: true, action, item });
          }
          if (action === "search_web") {
            const platformRaw = cleanStr(args.platform);
            const webScopeRaw = cleanStr(args.web_scope);
            const toneRaw = cleanStr(args.tone);
            const scopeRaw = cleanStr(args.scope);
            const carrierRaw = cleanStr(args.carrier);
            const sortRaw = cleanStr(args.sort);
            const limit =
              typeof args.limit === "number" && Number.isFinite(args.limit)
                ? Math.max(1, Math.min(40, Math.round(args.limit)))
                : 12;
            const cleanedQ = cleanStr(args.q) ? cleanReferenceSearchQuery(cleanStr(args.q)!) : "";
            const res = await getInspiration().searchWebInspirationAsync({
              ...(cleanedQ ? { q: cleanedQ } : {}),
              ...(platformRaw === "web" || platformRaw === "mobile" || platformRaw === "all"
                ? { platform: platformRaw }
                : {}),
              ...(webScopeRaw === "full-site" ||
              webScopeRaw === "section" ||
              webScopeRaw === "b-end" ||
              webScopeRaw === "all"
                ? { webScope: webScopeRaw }
                : {}),
              ...(toneRaw === "light" || toneRaw === "dark" || toneRaw === "all"
                ? { tone: toneRaw }
                : {}),
              ...(cleanStr(args.industry) ? { industry: cleanStr(args.industry) } : {}),
              ...(cleanStr(args.category) ? { category: cleanStr(args.category) } : {}),
              ...(cleanStr(args.style) ? { style: cleanStr(args.style) } : {}),
              ...(scopeRaw === "full-site" || scopeRaw === "module" || scopeRaw === "all"
                ? { scope: scopeRaw }
                : {}),
              ...(carrierRaw === "live-page" || carrierRaw === "screenshot" || carrierRaw === "all"
                ? { carrier: carrierRaw }
                : {}),
              ...(sortRaw === "latest" || sortRaw === "random" ? { sort: sortRaw } : {}),
              limit,
            });
            return okResult({ ok: true, action, ...res });
          }
          if (action === "search_dataviz") {
            const sortRaw = cleanStr(args.sort);
            const toneRaw = cleanStr(args.tone);
            const limit =
              typeof args.limit === "number" && Number.isFinite(args.limit)
                ? Math.max(1, Math.min(40, Math.round(args.limit)))
                : 12;
            const cleanedQ = cleanStr(args.q) ? cleanReferenceSearchQuery(cleanStr(args.q)!) : "";
            const res = await getInspiration().searchDatavizInspirationAsync({
              ...(cleanedQ ? { q: cleanedQ } : {}),
              ...(toneRaw === "light" || toneRaw === "dark" || toneRaw === "all"
                ? { tone: toneRaw }
                : {}),
              ...(cleanStr(args.category) ? { category: cleanStr(args.category) } : {}),
              ...(cleanStr(args.style) ? { style: cleanStr(args.style) } : {}),
              ...(sortRaw === "latest" || sortRaw === "random" ? { sort: sortRaw } : {}),
              limit,
            });
            return okResult({ ok: true, action, ...res });
          }
          if (action === "search_slides") {
            const mode = cleanStr(args.mode);
            const toneRaw = cleanStr(args.tone);
            const tone =
              toneRaw === "light" || toneRaw === "dark" || toneRaw === "all" ? toneRaw : undefined;
            if (mode === "anchor_set") {
              const anchor = await getInspiration().pickSlidesAnchorSetAsync({
                ...(cleanStr(args.style) ? { style: cleanStr(args.style) } : {}),
                ...(tone ? { tone } : {}),
                ...(cleanStr(args.q) ? { q: cleanStr(args.q) } : {}),
              });
              return okResult({ ok: true, action, mode: "anchor_set", ...anchor });
            }
            const sortRaw = cleanStr(args.sort);
            const limit =
              typeof args.limit === "number" && Number.isFinite(args.limit)
                ? Math.max(1, Math.min(40, Math.round(args.limit)))
                : 12;
            const cleanedQ = cleanStr(args.q) ? cleanReferenceSearchQuery(cleanStr(args.q)!) : "";
            const res = await getInspiration().searchSlidesInspirationAsync({
              ...(cleanedQ ? { q: cleanedQ } : {}),
              ...(tone ? { tone } : {}),
              ...(cleanStr(args.category) ? { category: cleanStr(args.category) } : {}),
              ...(cleanStr(args.style) ? { style: cleanStr(args.style) } : {}),
              ...(sortRaw === "latest" || sortRaw === "random" ? { sort: sortRaw } : {}),
              limit,
            });
            return okResult({ ok: true, action, ...res });
          }
          return errResult(`Unsupported loom_inspiration action: ${action}`);
        }
        default:
          return errResult(`Unknown Loom MCP tool: ${name}`);
      }
    } catch (error) {
      return errResult(error instanceof Error ? error.message : String(error));
    }
  }

  const DESIGNPOD_MCP_PROMPTS: ReadonlyArray<
    LoomMcpPromptDescriptor & {
      readonly build: (args: Record<string, string>) => LoomMcpPromptGetResult;
    }
  > = [
    {
      name: "loom-create-webpage",
      description: pickLoomText(
        locale,
        "在 Loom 画布创建高质感交互网页，可绑定设计规范并嵌入真实配图。",
        "Create a high-craft interactive webpage on the Loom canvas, optionally bound to a Design System with generated imagery.",
      ),
      arguments: [
        {
          name: "topic",
          description: pickLoomText(locale, "网页主题或产品名称", "Webpage topic or product name"),
          required: true,
        },
        {
          name: "design_system_id",
          description: pickLoomText(
            locale,
            "可选设计规范 ID（DESIGN.md）",
            "Optional Design System ID (DESIGN.md)",
          ),
          required: false,
        },
      ],
      build: (args) => ({
        description: pickLoomText(
          locale,
          "创建高质感 Loom 交互网页",
          "Create high-craft Loom interactive webpage",
        ),
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: pickLoomText(
                locale,
                `请基于主题「${args.topic || "品牌展示页"}」在 Loom 画布创建网页。${
                  args.design_system_id
                    ? `请先读取设计规范 ${args.design_system_id}（loom://design-systems/${args.design_system_id}）并严格复用其颜色、字体与间距 token。`
                    : ""
                } 完成后返回可点击的画布卡片链接与视觉质检摘要。`,
                `Create an interactive webpage on the Loom canvas for "${args.topic || "Brand Showcase Page"}".${
                  args.design_system_id
                    ? ` First read design system ${args.design_system_id} (loom://design-systems/${args.design_system_id}) and strictly reuse its color, typography, and spacing tokens.`
                    : ""
                } Return clickable canvas card links and a visual quality summary when done.`,
              ),
            },
          },
        ],
      }),
    },
    {
      name: "loom-extract-design-system",
      description: pickLoomText(
        locale,
        "从参考网页 URL 提取完整 DESIGN.md 设计规范并入库。",
        "Extract a complete DESIGN.md design system from a reference webpage URL and save it to the library.",
      ),
      arguments: [
        {
          name: "url",
          description: pickLoomText(locale, "参考站点 URL", "Reference website URL"),
          required: true,
        },
      ],
      build: (args) => ({
        description: pickLoomText(
          locale,
          "从参考网站提炼 DESIGN.md 设计规范",
          "Extract DESIGN.md design system from reference website",
        ),
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: pickLoomText(
                locale,
                `请分析参考网址 ${args.url || ""} 的色彩体系、排版层级、圆角阴影与交互动效，整理为完整的 DESIGN.md 并保存到设计规范库。`,
                `Analyze the color system, typography hierarchy, border radius/shadows, and interaction motion of ${args.url || ""}, compile a complete DESIGN.md, and save it to the Design System library.`,
              ),
            },
          },
        ],
      }),
    },
    {
      name: "loom-run-workflow",
      description: pickLoomText(
        locale,
        "按自然语言意图匹配并检视对应的 Loom 自动化工作流结构与触发参数。",
        "Match a natural-language intent to a saved Loom workflow and inspect its graph and trigger parameters.",
      ),
      arguments: [
        {
          name: "intent",
          description: pickLoomText(locale, "需要自动化的任务目标", "Task goal to automate"),
          required: true,
        },
      ],
      build: (args) => ({
        description: pickLoomText(
          locale,
          "意图匹配并检视 Loom 工作流",
          "Match intent and inspect Loom workflow",
        ),
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: pickLoomText(
                locale,
                `请先通过 loom_workflow(action="match_intent", intent="${args.intent || ""}") 匹配最相符的已保存工作流，再用 loom_workflow(action="get", workflow_id=...) 检视其节点结构与触发输入，总结需要准备的参数并说明如何启动执行（MCP 工具本身仅支持只读查询）。`,
                `Use loom_workflow(action="match_intent", intent="${args.intent || ""}") to find the best matching saved workflow, then call loom_workflow(action="get", workflow_id=...) to inspect its node graph and trigger inputs, summarize the required parameters, and explain how to trigger execution (the MCP tool is read-only).`,
              ),
            },
          },
        ],
      }),
    },
    {
      name: "loom-storyboard-to-video",
      description: pickLoomText(
        locale,
        "先规划多镜分镜脚本，再串联视频生成与时间轴剪辑成片。",
        "Plan a multi-shot storyboard script, then chain video generation and timeline editing into a finished cut.",
      ),
      arguments: [
        {
          name: "story",
          description: pickLoomText(
            locale,
            "故事梗概或宣传片需求",
            "Story outline or promo video brief",
          ),
          required: true,
        },
      ],
      build: (args) => ({
        description: pickLoomText(
          locale,
          "分镜策划到视频成片流水线",
          "Storyboard-to-video production pipeline",
        ),
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: pickLoomText(
                locale,
                `请为「${args.story || ""}」先在画布拆分 3-6 镜分镜脚本（含景别、运动与画面提示词），再调用视频模型与剪辑时间轴完成成片装配。`,
                `For "${args.story || ""}", first draft a 3-6 shot storyboard script on the canvas (including framing, camera motion, and visual prompts), then invoke video generation models and timeline assembly to produce the final video.`,
              ),
            },
          },
        ],
      }),
    },
    {
      name: "loom-inspiration-remix",
      description: pickLoomText(
        locale,
        "检索 Loom 灵感广场与每日热点案例，挑出高契合参考落回画布二创。",
        "Search Loom's Inspiration Gallery and trending references, pick top matches, and remix them onto the canvas.",
      ),
      arguments: [
        {
          name: "query",
          description: pickLoomText(locale, "风格/行业关键词", "Style or industry keywords"),
          required: true,
        },
      ],
      build: (args) => ({
        description: pickLoomText(
          locale,
          "灵感检索与画布二创",
          "Inspiration search and canvas remix",
        ),
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: pickLoomText(
                locale,
                `请调用 loom_inspiration(action="search_gallery") 检索「${args.query || "现代极简"}」相关高分视觉灵感案例，挑选 2-3 个参考放回画布并说明可复用的版式结构。`,
                `Call loom_inspiration(action="search_gallery") to find high-scoring visual inspiration for "${args.query || "modern minimalist"}", place 2-3 strong references back onto the canvas, and outline reusable layout patterns.`,
              ),
            },
          },
        ],
      }),
    },
    {
      name: "loom-workspace-audit",
      description: pickLoomText(
        locale,
        "快速巡检 Loom 工作区模型、画布状态、设计规范与工作流就绪情况。",
        "Audit Loom workspace model readiness, canvas state, design systems, and workflows.",
      ),
      arguments: [],
      build: () => ({
        description: pickLoomText(locale, "Loom 工作区全貌巡检", "Loom workspace readiness audit"),
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: pickLoomText(
                locale,
                "请读取 loom://diagnostics、loom://canvas/state、loom://workflows/index 与 loom://design-systems/index，输出当前空间能力就绪报告与下一步优化建议。",
                "Read loom://diagnostics, loom://canvas/state, loom://workflows/index, and loom://design-systems/index, then produce a workspace readiness report with recommended next steps.",
              ),
            },
          },
        ],
      }),
    },
  ];

  async function listResources(): Promise<LoomMcpResourceDescriptor[]> {
    const base: LoomMcpResourceDescriptor[] = [
      {
        uri: "loom://canvas/state",
        name: pickLoomText(locale, "当前画布状态", "Current canvas state"),
        description: pickLoomText(
          locale,
          "活跃 Loom 画布项目的节点、连线与项目元信息 JSON。",
          "JSON snapshot of nodes, edges, and metadata for the active Loom canvas project.",
        ),
        mimeType: "application/json",
      },
      {
        uri: "loom://design-systems/index",
        name: pickLoomText(locale, "设计规范目录", "Design systems catalog"),
        description: pickLoomText(
          locale,
          "当前空间下所有 DESIGN.md 设计规范的摘要列表。",
          "Summary list of all DESIGN.md design systems in the current space.",
        ),
        mimeType: "application/json",
      },
      {
        uri: "loom://workflows/index",
        name: pickLoomText(locale, "工作流目录", "Workflows catalog"),
        description: pickLoomText(
          locale,
          "当前空间所有已保存工作流的定义摘要。",
          "Summary list of all saved workflow definitions in the current space.",
        ),
        mimeType: "application/json",
      },
      {
        uri: "loom://diagnostics",
        name: pickLoomText(locale, "工作区诊断快照", "Workspace diagnostics snapshot"),
        description: pickLoomText(
          locale,
          "非敏感的模型就绪度、默认偏好与资产计数快照。",
          "Non-sensitive snapshot of model readiness, default preferences, and asset counts.",
        ),
        mimeType: "application/json",
      },
    ];
    try {
      const assets = getDesignSystemStore().list().assets;
      for (const item of assets.slice(0, 20)) {
        base.push({
          uri: `loom://design-systems/${item.id}`,
          name: `DESIGN.md · ${item.name}`,
          description:
            item.description ||
            pickLoomText(
              locale,
              "设计规范完整 Markdown 定义",
              "Full Markdown definition of the design system",
            ),
          mimeType: "text/markdown",
        });
      }
    } catch {
      // Best-effort index enrichment
    }
    return base;
  }

  async function readResource(uri: string): Promise<LoomMcpResourceReadResult> {
    const normalized = uri.trim();
    if (normalized === "loom://canvas/state") {
      const key = compositeKeyFor(undefined);
      const listed = await canvasStore.listProjects(key, locale);
      const state = await canvasStore.getCanvasState(key, listed.activeProjectId, locale);
      return {
        contents: [
          {
            uri: normalized,
            mimeType: "application/json",
            text: JSON.stringify(
              {
                projectId: listed.activeProjectId,
                projects: listed.projects,
                revision: state.revision,
                state: state.state,
              },
              null,
              2,
            ),
          },
        ],
      };
    }
    if (normalized === "loom://design-systems/index") {
      const { assets } = getDesignSystemStore().list();
      return {
        contents: [
          {
            uri: normalized,
            mimeType: "application/json",
            text: JSON.stringify({ total: assets.length, assets }, null, 2),
          },
        ],
      };
    }
    if (normalized.startsWith("loom://design-systems/")) {
      const id = decodeURIComponent(normalized.slice("loom://design-systems/".length)).trim();
      const asset = await getDesignSystemStore().getWithMirror(id);
      if (!asset) {
        throw new Error(`Design system not found: ${id}`);
      }
      return {
        contents: [
          {
            uri: normalized,
            mimeType: "text/markdown",
            text: asset.markdown,
          },
        ],
      };
    }
    if (normalized === "loom://workflows/index") {
      const store = getWorkflowStore();
      const workflows = store.list(locale).map((wf) => {
        const latestRun = store.listRuns(wf.id, 1)[0];
        return {
          id: wf.id,
          name: wf.name,
          description: wf.description,
          nodeCount: wf.nodes.length,
          edgeCount: wf.edges.length,
          latestRunStatus: latestRun?.status ?? null,
        };
      });
      return {
        contents: [
          {
            uri: normalized,
            mimeType: "application/json",
            text: JSON.stringify({ total: workflows.length, workflows }, null, 2),
          },
        ],
      };
    }
    if (normalized === "loom://diagnostics") {
      await ensureMediaReady();
      const [catalog, mediaConfig] = await Promise.all([
        Promise.resolve(getLoomMediaModelsCatalog()),
        mediaService.getConfig(),
      ]);
      const browserProfiles = readWorkspaceBrowserProfiles(dataRoot, defaultSpaceKey);
      const mediaOverrides = readWorkspaceMediaOverrides(dataRoot, defaultSpaceKey);
      const botDefaults = readWorkspaceBotDefaults(dataRoot, defaultSpaceKey);
      const dsCount = getDesignSystemStore().list().assets.length;
      const wfCount = getWorkflowStore().list(locale).length;
      return {
        contents: [
          {
            uri: normalized,
            mimeType: "application/json",
            text: JSON.stringify(
              {
                spaceId: defaultSpaceKey,
                agentId: defaultAgentKey,
                defaultImageModel: mediaConfig.defaultImageModel ?? null,
                defaultVideoModel: mediaConfig.defaultVideoModel ?? null,
                defaultMusicModel: mediaConfig.defaultMusicModel ?? null,
                mediaCatalogCounts: {
                  image: catalog.image.length,
                  video: catalog.video.length,
                  music: catalog.music?.length ?? 0,
                },
                mediaOverrides,
                botDefaults,
                browserDefault: browserProfiles.defaultBrowser,
                counts: {
                  designSystems: dsCount,
                  workflows: wfCount,
                },
              },
              null,
              2,
            ),
          },
        ],
      };
    }
    throw new Error(`Resource not found: ${normalized}`);
  }

  function listPrompts(): LoomMcpPromptDescriptor[] {
    return DESIGNPOD_MCP_PROMPTS.map(({ build: _build, ...descriptor }) => descriptor);
  }

  function getPrompt(name: string, args: Record<string, string> = {}): LoomMcpPromptGetResult {
    const prompt = DESIGNPOD_MCP_PROMPTS.find((p) => p.name === name);
    if (!prompt) {
      throw new Error(`Prompt not found: ${name}`);
    }
    return prompt.build(args);
  }

  async function handleJsonRpc(request: unknown): Promise<LoomMcpJsonRpcResponse | null> {
    if (!isRecord(request)) {
      return {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid JSON-RPC request object." },
      };
    }

    const id = (request.id ?? null) as string | number | null;
    const method = typeof request.method === "string" ? request.method : "";
    const params = isRecord(request.params) ? request.params : {};

    // Notifications without id receive no JSON-RPC response
    if (method.startsWith("notifications/") && !("id" in request)) {
      return null;
    }

    if (method === "initialize") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
            prompts: { listChanged: false },
          },
          serverInfo: { name: "@designpod/mcp-server", version: "0.1.0" },
        },
      };
    }

    if (method === "notifications/initialized") {
      return null;
    }

    if (method === "ping") {
      return { jsonrpc: "2.0", id, result: {} };
    }

    if (method === "tools/list") {
      return { jsonrpc: "2.0", id, result: { tools: DESIGNPOD_MCP_TOOLS } };
    }

    if (method === "tools/call") {
      const toolName = typeof params.name === "string" ? params.name : "";
      if (!toolName) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: "Missing params.name for tools/call." },
        };
      }
      const toolArgs = isRecord(params.arguments) ? params.arguments : {};
      const result = await callTool(toolName, toolArgs);
      return { jsonrpc: "2.0", id, result };
    }

    if (method === "resources/list") {
      return { jsonrpc: "2.0", id, result: { resources: await listResources() } };
    }

    if (method === "resources/read") {
      const uri = typeof params.uri === "string" ? params.uri : "";
      if (!uri) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: "Missing params.uri for resources/read." },
        };
      }
      try {
        return { jsonrpc: "2.0", id, result: await readResource(uri) };
      } catch (error) {
        return {
          jsonrpc: "2.0",
          id,
          error: {
            code: -32002,
            message: error instanceof Error ? error.message : String(error),
          },
        };
      }
    }

    if (method === "prompts/list") {
      return { jsonrpc: "2.0", id, result: { prompts: listPrompts() } };
    }

    if (method === "prompts/get") {
      const promptName = typeof params.name === "string" ? params.name : "";
      if (!promptName) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: "Missing params.name for prompts/get." },
        };
      }
      const rawArgs = isRecord(params.arguments) ? params.arguments : {};
      const strArgs: Record<string, string> = {};
      for (const [k, v] of Object.entries(rawArgs)) {
        if (typeof v === "string") strArgs[k] = v;
      }
      try {
        return { jsonrpc: "2.0", id, result: getPrompt(promptName, strArgs) };
      } catch (error) {
        return {
          jsonrpc: "2.0",
          id,
          error: {
            code: -32602,
            message: error instanceof Error ? error.message : String(error),
          },
        };
      }
    }

    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  }

  const close = () => {
    try {
      workflowStore?.close();
    } catch {
      // Ignore close errors
    }
    workflowStore = null;
    try {
      (assetStore as { close?: () => void } | null)?.close?.();
    } catch {
      // Ignore close errors
    }
    assetStore = null;
    try {
      (designSystemStore as { close?: () => void } | null)?.close?.();
    } catch {
      // Ignore close errors
    }
    designSystemStore = null;
    try {
      (inspirationService as { close?: () => void } | null)?.close?.();
    } catch {
      // Ignore close errors
    }
    inspirationService = null;
  };

  return {
    listTools: () => [...DESIGNPOD_MCP_TOOLS],
    callTool,
    listResources,
    readResource,
    listPrompts,
    getPrompt,
    handleJsonRpc,
    close,
  };
}

/**
 * Runs a line-delimited JSON-RPC 2.0 MCP server over stdio.
 * Keeps stdout reserved strictly for JSON-RPC responses.
 */
export function startLoomMcpStdioServer(options: LoomMcpServerOptions): { close: () => void } {
  const server = createLoomMcpServer(options);
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    void (async () => {
      try {
        const req = JSON.parse(trimmed) as unknown;
        const res = await server.handleJsonRpc(req);
        if (res) {
          process.stdout.write(`${JSON.stringify(res)}\n`);
        }
      } catch (error) {
        process.stdout.write(
          `${JSON.stringify({
            jsonrpc: "2.0",
            id: null,
            error: {
              code: -32700,
              message: error instanceof Error ? error.message : "Parse error",
            },
          })}\n`,
        );
      }
    })();
  });

  return {
    close: () => {
      rl.close();
      server.close();
    },
  };
}
