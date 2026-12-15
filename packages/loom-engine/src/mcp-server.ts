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
import type { SearchableLibraryAssetKind } from "./agent-tools/library-assets.js";
import { openLibraryAsset, searchLibraryAssets } from "./agent-tools/library-assets.js";
import { sanitizeLoomSegment } from "./atomic-fs.js";
import { applyQueuedOp, LoomCanvasStore } from "./canvas-store.js";
import { isLoomVisualGalleryEnabled } from "./cloud-mirror.js";
import { LoomDesignSystemStore } from "./design-system/store.js";
import { LoomInspirationService } from "./inspiration/inspiration-service.js";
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
  // Group 1: Canvas
  {
    name: "loom_canvas_list_projects",
    description: "List Loom infinite canvas projects in the configured workspace.",
    inputSchema: {
      type: "object",
      properties: {
        agent_id: { type: "string", description: "Target assistant agent ID." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "loom_canvas_read",
    description: "Read nodes, edges, and workspace files of a Loom canvas project.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: {
          type: "string",
          description: "Canvas project ID (defaults to active project).",
        },
        agent_id: { type: "string", description: "Target assistant agent ID." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "loom_canvas_read_file",
    description: "Read a UTF-8 text, Markdown, HTML, or JSON file from a Loom assistant workspace.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Workspace-relative file path to read." },
        agent_id: { type: "string", description: "Target assistant agent ID." },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_canvas_write_file",
    description: "Write a UTF-8 text file into a Loom assistant workspace.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Workspace-relative destination file path." },
        text: { type: "string", description: "UTF-8 file content to write." },
        agent_id: { type: "string", description: "Target assistant agent ID." },
      },
      required: ["path", "text"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_canvas_upsert_card",
    description: "Create or update a card on the target Loom canvas project.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Card display title." },
        kind: {
          type: "string",
          description: "Card kind (e.g. note, table, webpage, presentation).",
        },
        content: { type: "string", description: "Inline text or Markdown content for the card." },
        file_path: {
          type: "string",
          description: "Optional workspace-relative file path linked to the card.",
        },
        project_id: {
          type: "string",
          description: "Target canvas project ID (defaults to active project).",
        },
        agent_id: { type: "string", description: "Target assistant agent ID." },
      },
      required: ["title"],
      additionalProperties: false,
    },
  },
  // Group 2: Library
  {
    name: "loom_library_search",
    description:
      "Search assets in the user's Loom Personal Library by keyword, tags, kind, folder, or shared space.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search keyword query." },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Filter by exact tag names.",
        },
        kind: {
          type: "string",
          description: "Filter by asset kind (e.g. image, video, text, webpage).",
        },
        folder_id: { type: "string", description: "Optional folder ID filter (or 'root')." },
        space_id: { type: "string", description: "Optional shared space ID filter." },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 20,
          description: "Maximum number of hits (1-20).",
        },
        agent_id: { type: "string", description: "Target assistant agent ID." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "loom_library_use_asset",
    description:
      "Open a Personal Library asset by asset_id, optionally stage its file into the assistant workspace, and inspect metadata, OCR text, and reverse-prompt.",
    inputSchema: {
      type: "object",
      properties: {
        asset_id: {
          type: "string",
          description: "Target asset ID returned by loom_library_search.",
        },
        stage_to_workspace: {
          type: "boolean",
          description: "Copy the asset file into the Loom workspace (default true).",
        },
        include_prompt: {
          type: "boolean",
          description: "Include saved reverse-prompt, tags, style, and OCR text (default true).",
        },
        agent_id: { type: "string", description: "Target assistant agent ID." },
      },
      required: ["asset_id"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_library_save_asset",
    description: "Save an existing Loom workspace file into the Personal Library.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Workspace-relative file path to save." },
        name: { type: "string", description: "Optional display name in the Personal Library." },
        description: { type: "string", description: "Optional asset description." },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Optional tags to attach to the asset.",
        },
        agent_id: { type: "string", description: "Source assistant agent ID." },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  // Group 3: Media Engine
  {
    name: "loom_media_list_models",
    description: "List ready image, video, and music generation models and workspace readiness.",
    inputSchema: {
      type: "object",
      properties: {
        surface: {
          type: "string",
          enum: ["image", "video", "music", "all"],
          description: "Media modality filter.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "loom_media_list_tasks",
    description: "Inspect recent or running Loom media generation tasks.",
    inputSchema: {
      type: "object",
      properties: {
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          description: "Maximum tasks to return (1-50).",
        },
        agent_id: { type: "string", description: "Target assistant agent ID." },
      },
      additionalProperties: false,
    },
  },
  // Group 4: Workflows
  {
    name: "loom_workflow_list",
    description: "List saved Loom workflows in this space.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "loom_workflow_get",
    description: "Get full node graph, edges, and recent runs for a Loom workflow.",
    inputSchema: {
      type: "object",
      properties: {
        workflow_id: { type: "string", description: "Workflow ID to retrieve." },
      },
      required: ["workflow_id"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_workflow_match_intent",
    description: "Match a natural-language user intent against chat-triggered Loom workflows.",
    inputSchema: {
      type: "object",
      properties: {
        intent: { type: "string", description: "Natural-language user request or goal to match." },
      },
      required: ["intent"],
      additionalProperties: false,
    },
  },
  // Group 5: Design Systems & Inspiration
  {
    name: "loom_design_system_list",
    description:
      "List curated and extracted DESIGN.md design systems in Loom, with optional multi-axis filtering by polarity, brand hue, industry domain, visual style, layout structure, and display font.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Optional search filter by name, description, font, URL, or tag.",
        },
        source: {
          type: "string",
          enum: ["all", "preset", "custom"],
          description: "Source filter ('all', 'preset', or 'custom').",
        },
        tone: {
          type: "string",
          enum: ["all", "light", "dark"],
          description: "Color polarity filter ('light' or 'dark').",
        },
        color_hue: {
          type: "string",
          enum: ["neutral", "blue", "purple", "green", "red", "orange", "yellow"],
          description: "Brand primary/accent hue family filter.",
        },
        domain: {
          type: "string",
          description:
            "Industry/domain filter: ai|dev-tech|saas|fintech|creative|consumer|health|media or keyword.",
        },
        style: {
          type: "string",
          description:
            "Visual style filter: minimal|editorial|precision|organic|dark-glow|swiss-grid|glass-3d|vibrant or keyword.",
        },
        layout: {
          type: "string",
          description:
            "Layout structure filter: centered|bento|split|fullbleed|single-col|workspace or keyword.",
        },
        font_style: {
          type: "string",
          enum: ["sans", "geometric", "serif"],
          description: "Display typography temperament filter.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          description: "Maximum results to return (default 20, max 50).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "loom_design_system_get",
    description: "Read the full DESIGN.md markdown and CSS tokens of a Loom Design System.",
    inputSchema: {
      type: "object",
      properties: {
        asset_id: { type: "string", description: "Design System asset ID." },
      },
      required: ["asset_id"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_inspiration_search",
    description:
      "Search Loom's cloud pure-aesthetic Visual Inspiration Gallery (supports 4 aesthetic transfer domains, anti-copy exclude_words, 8 visual craft tags, and CIELAB palette matching).",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string", description: "Style, composition, lighting, or aesthetic query." },
        mode: {
          type: "string",
          enum: ["gallery", "ai_reference"],
          description: "Retrieval mode: 'ai_reference' (anti-copy pure aesthetic) or 'gallery'.",
        },
        domain: {
          type: "string",
          enum: ["all", "editorial_poster", "object_space", "portrait_char", "illus_graphic"],
          description: "Aesthetic transfer domain lock.",
        },
        purpose: { type: "string", description: "Optional usage/purpose bucket filter." },
        style: { type: "string", description: "Optional medium/style filter." },
        aspect: {
          type: "string",
          description: "Optional aspect filter (竖图/横图/方图 or portrait/landscape/square).",
        },
        tone: {
          type: "string",
          enum: ["all", "light", "dark"],
          description: "Light/dark polarity.",
        },
        hue: {
          type: "string",
          description: "Optional hue bucket (neutral/orange/blue/red/green/yellow/purple).",
        },
        density: { type: "string", description: "Visual density (minimal/moderate/rich)." },
        skeleton: {
          type: "string",
          description:
            "Composition skeleton (symmetrical/centered/asymmetrical/grid/framed/fullbleed/collage).",
        },
        has_text: {
          type: "string",
          enum: ["all", "yes", "no"],
          description: "Typography presence.",
        },
        angle: { type: "string", description: "Camera angle (eye_level/flat/low_angle/top_down)." },
        exclude_words: {
          type: "array",
          items: { type: "string" },
          description: "Subject nouns to exclude for anti-copy cross-category borrowing.",
        },
        colors: {
          type: "array",
          items: {
            type: "object",
            properties: {
              hex: { type: "string" },
              pct: { type: "number" },
            },
            required: ["hex"],
          },
          description: "Optional CIELAB palette targets with optional percentage coverage.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 30,
          description: "Maximum results to return (1-30).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "loom_inspiration_similar",
    description:
      "Find Pinterest-style visually similar aesthetic references from a seed item ID, or run Image+Text Remix with an optional delta query.",
    inputSchema: {
      type: "object",
      properties: {
        seed_id: { type: "string", description: "Seed visual gallery item ID." },
        q: {
          type: "string",
          description: "Optional remix delta text (e.g. 'dark gold minimalist').",
        },
        mix_alpha: { type: "number", description: "Seed image weight for remix (default 0.65)." },
        same_domain: {
          type: "boolean",
          description: "Keep recommendations inside the same aesthetic domain (default true).",
        },
        exclude_words: {
          type: "array",
          items: { type: "string" },
          description: "Optional anti-copy subject exclusions.",
        },
        search_id: { type: "string", description: "Optional searchId for telemetry linkage." },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 24,
          description: "Max similar items (default 12).",
        },
      },
      required: ["seed_id"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_inspiration_item",
    description:
      "Fetch full 6-dimension aesthetic DNA and high-res metadata for a picked visual inspiration item (step-2 after search).",
    inputSchema: {
      type: "object",
      properties: {
        item_id: { type: "string", description: "Visual inspiration item ID." },
        search_id: {
          type: "string",
          description: "Optional searchId from loom_inspiration_search.",
        },
      },
      required: ["item_id"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_inspiration_web_search",
    description:
      "Search Loom's curated Web Inspiration showcase library with platform, page scope, tone polarity, industry, category, and style filters.",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string", description: "Search keyword (Chinese or English)." },
        platform: {
          type: "string",
          enum: ["all", "web", "mobile"],
          description: "Platform filter.",
        },
        web_scope: {
          type: "string",
          enum: ["all", "full-site", "section", "b-end"],
          description: "Page scope bucket filter.",
        },
        tone: {
          type: "string",
          enum: ["all", "light", "dark"],
          description: "Theme polarity filter.",
        },
        industry: { type: "string", description: "Industry filter." },
        category: { type: "string", description: "Web category filter." },
        style: { type: "string", description: "Visual style filter." },
        scope: {
          type: "string",
          enum: ["all", "full-site", "module"],
          description: "Scope filter.",
        },
        carrier: {
          type: "string",
          enum: ["all", "live-page", "screenshot"],
          description: "Carrier filter.",
        },
        sort: { type: "string", enum: ["latest", "random"], description: "Sort order." },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 40,
          description: "Maximum results (1-40, default 12).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "loom_inspiration_dataviz_search",
    description:
      "Search Loom's curated Data Visualization, Charts, KPI Cards & Architecture Diagrams library by keyword, category, tone, and style.",
    inputSchema: {
      type: "object",
      properties: {
        q: {
          type: "string",
          description:
            "Search keyword (Chinese or English, e.g. 折线图, KPI, sankey, workflow diagram).",
        },
        tone: {
          type: "string",
          enum: ["all", "light", "dark"],
          description: "Theme polarity filter.",
        },
        category: { type: "string", description: "Chart or diagram category filter." },
        style: { type: "string", description: "Visual style filter." },
        sort: { type: "string", enum: ["latest", "random"], description: "Sort order." },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 40,
          description: "Maximum results (1-40, default 12).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "loom_inspiration_slides_search",
    description:
      "Search Loom's curated 16:9 PPT Single-Slide Inspiration library (9 slide roles x 6 design aesthetics) or fetch a 3-slide same-aesthetic anchor_set to lock a deck-level DESIGN.md.",
    inputSchema: {
      type: "object",
      properties: {
        q: {
          type: "string",
          description:
            "Search keyword (Chinese or English, e.g. 封面, KPI, 架构图, bento, roadmap).",
        },
        mode: {
          type: "string",
          enum: ["search", "anchor_set"],
          description:
            "Use 'anchor_set' to fetch 3 cohesive 8-9pt slides from the same aesthetic (Cover + KPI/Chart + Arch/Bento).",
        },
        tone: {
          type: "string",
          enum: ["all", "light", "dark"],
          description: "Theme polarity filter.",
        },
        category: {
          type: "string",
          description:
            "Slide role filter (9 roles, e.g. 封面 / 章节过渡, 核心指标 / KPI, 架构 / 流程拆解).",
        },
        style: {
          type: "string",
          description:
            "Deck aesthetic filter (6 aesthetics: 国际瑞士网格, 当代编辑社论, 科技发布会, 工程蓝图, 先锋品牌视觉, 静奢画册).",
        },
        sort: { type: "string", enum: ["latest", "random"], description: "Sort order." },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 40,
          description: "Maximum results (1-40, default 12).",
        },
      },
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
      workflowStore = new LoomWorkflowStore(join(engineDataRoot, "workflows", defaultSpaceKey));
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
        case "loom_canvas_list_projects": {
          const list = await canvasStore.listProjects(compositeKeyFor(args.agent_id), locale);
          return okResult({ ok: true, ...list });
        }
        case "loom_canvas_read": {
          const key = compositeKeyFor(args.agent_id);
          const list = await canvasStore.listProjects(key, locale);
          const projectId = cleanStr(args.project_id, list.activeProjectId);
          const [snapshot, files] = await Promise.all([
            canvasStore.getCanvasState(key, projectId, locale),
            canvasStore.listFiles(key).catch(() => []),
          ]);
          return okResult({
            ok: true,
            projectId,
            revision: snapshot.revision,
            state: snapshot.state,
            files: files.slice(0, 100),
          });
        }
        case "loom_canvas_read_file": {
          const path = cleanStr(args.path);
          if (!path) return errResult("path is required.");
          const file = await canvasStore.readTextFile(compositeKeyFor(args.agent_id), path, locale);
          return okResult({ ok: true, path, content: file.content, size: file.size });
        }
        case "loom_canvas_write_file": {
          const path = cleanStr(args.path);
          if (!path) return errResult("path is required.");
          const text = typeof args.text === "string" ? args.text : "";
          const saved = await canvasStore.writeFile({
            agentId: compositeKeyFor(args.agent_id),
            path,
            text,
          });
          return okResult({ ok: true, file: saved });
        }
        case "loom_canvas_upsert_card": {
          const title = cleanStr(args.title);
          if (!title) return errResult("title is required.");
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
            projectId,
            revision: patched.revision,
            nodeId: touched?.nodeIds?.[0] ?? null,
          });
        }
        case "loom_library_search": {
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
              listAssets: () => getAssetStore().list(),
              workflows: () => null,
            },
          );
          return okResult({ ok: true, ...result });
        }
        case "loom_library_use_asset": {
          const assetId = cleanStr(args.asset_id);
          if (!assetId) return errResult("asset_id is required.");
          const store = getAssetStore();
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
          return okResult({ ok: true, ...opened });
        }
        case "loom_library_save_asset": {
          const path = cleanStr(args.path);
          if (!path) return errResult("path is required.");
          const saved = await getAssetStore().saveFromWorkspaceFile(
            canvasStore,
            {
              agentId: compositeKeyFor(args.agent_id),
              path,
              ...(cleanStr(args.name) ? { name: cleanStr(args.name) } : {}),
            },
            locale,
          );
          const desc = typeof args.description === "string" ? args.description : undefined;
          const tags = Array.isArray(args.tags)
            ? args.tags.filter((t): t is string => typeof t === "string")
            : undefined;
          const finalAsset =
            desc !== undefined || (tags && tags.length > 0)
              ? getAssetStore().patch(
                  saved.id,
                  {
                    ...(desc !== undefined ? { description: desc } : {}),
                    ...(tags && tags.length > 0 ? { tags } : {}),
                  },
                  locale,
                )
              : saved;
          return okResult({
            ok: true,
            asset: { id: finalAsset.id, name: finalAsset.name, kind: finalAsset.kind },
          });
        }
        case "loom_media_list_models": {
          await ensureMediaReady();
          const [catalog, config] = await Promise.all([
            Promise.resolve(getLoomMediaModelsCatalog()),
            mediaService.getConfig(),
          ]);
          const surface = cleanStr(args.surface, "all");
          const isReady = (providerId: string) =>
            providerId === "codex" || providerId === "codex-cli"
              ? config.cliStatus.codex.available
              : providerId === "grok-cli"
                ? config.cliStatus.grok.available
                : Boolean(config.providers[providerId]?.configured);
          return okResult({
            ok: true,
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
        case "loom_media_list_tasks": {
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
            total: listed.tasks.length,
            tasks: listed.tasks.slice(0, limit),
          });
        }
        case "loom_workflow_list": {
          const workflows = getWorkflowStore()
            .list(locale)
            .map((wf) => ({
              id: wf.id,
              name: wf.name,
              description: wf.description,
              nodeCount: wf.nodes.length,
              edgeCount: wf.edges.length,
            }));
          return okResult({ ok: true, workflows });
        }
        case "loom_workflow_get": {
          const wfId = cleanStr(args.workflow_id);
          if (!wfId) return errResult("workflow_id is required.");
          const wf = getWorkflowStore().get(wfId, locale);
          if (!wf) return errResult(`Workflow not found: ${wfId}`);
          return okResult({ ok: true, workflow: wf });
        }
        case "loom_workflow_match_intent": {
          const intent = cleanStr(args.intent);
          if (!intent) return errResult("intent is required.");
          const matches = matchWorkflowsByIntent(getWorkflowStore().list(locale), intent);
          return okResult({ ok: true, intent, matches });
        }
        case "loom_design_system_list": {
          const listed = await getDesignSystemStore().listWithMirror();
          const query = cleanStr(args.query);
          const source = cleanStr(args.source) || "all";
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
          const filtered = listed.assets.filter((item) => {
            if (source === "preset" && !item.isPreset) return false;
            if (source === "custom" && item.isPreset) return false;
            return matchesDesignSystemFilters(item, filters, query);
          });
          return okResult({
            ok: true,
            total: listed.assets.length,
            matched: filtered.length,
            assets: filtered.slice(0, limit),
          });
        }
        case "loom_design_system_get": {
          const assetId = cleanStr(args.asset_id);
          if (!assetId) return errResult("asset_id is required.");
          const asset = await getDesignSystemStore().getWithMirror(assetId);
          if (!asset) return errResult(`Design system not found: ${assetId}`);
          return okResult({ ok: true, asset });
        }
        case "loom_inspiration_search": {
          if (!isLoomVisualGalleryEnabled()) {
            return errResult(
              "Visual gallery is disabled in this environment. Use loom_inspiration_web_search or loom_design_system_list instead.",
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
                .map((c) => ({ hex: c.hex, ...(typeof c.pct === "number" ? { pct: c.pct } : {}) }))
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
          return okResult({ ok: true, ...res });
        }
        case "loom_inspiration_similar": {
          if (!isLoomVisualGalleryEnabled()) {
            return errResult("Visual gallery is disabled in this environment.");
          }
          const seedId = cleanStr(args.seed_id);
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
          return okResult({ ok: true, ...res });
        }
        case "loom_inspiration_item": {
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
          return okResult({ ok: true, item });
        }
        case "loom_inspiration_web_search": {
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
          const res = await getInspiration().searchWebInspirationAsync({
            ...(cleanStr(args.q) ? { q: cleanStr(args.q) } : {}),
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
          return okResult({ ok: true, ...res });
        }
        case "loom_inspiration_dataviz_search": {
          const sortRaw = cleanStr(args.sort);
          const toneRaw = cleanStr(args.tone);
          const limit =
            typeof args.limit === "number" && Number.isFinite(args.limit)
              ? Math.max(1, Math.min(40, Math.round(args.limit)))
              : 12;
          const res = await getInspiration().searchDatavizInspirationAsync({
            ...(cleanStr(args.q) ? { q: cleanStr(args.q) } : {}),
            ...(toneRaw === "light" || toneRaw === "dark" || toneRaw === "all"
              ? { tone: toneRaw }
              : {}),
            ...(cleanStr(args.category) ? { category: cleanStr(args.category) } : {}),
            ...(cleanStr(args.style) ? { style: cleanStr(args.style) } : {}),
            ...(sortRaw === "latest" || sortRaw === "random" ? { sort: sortRaw } : {}),
            limit,
          });
          return okResult({ ok: true, ...res });
        }
        case "loom_inspiration_slides_search": {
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
            return okResult({ ok: true, mode: "anchor_set", ...anchor });
          }
          const sortRaw = cleanStr(args.sort);
          const limit =
            typeof args.limit === "number" && Number.isFinite(args.limit)
              ? Math.max(1, Math.min(40, Math.round(args.limit)))
              : 12;
          const res = await getInspiration().searchSlidesInspirationAsync({
            ...(cleanStr(args.q) ? { q: cleanStr(args.q) } : {}),
            ...(tone ? { tone } : {}),
            ...(cleanStr(args.category) ? { category: cleanStr(args.category) } : {}),
            ...(cleanStr(args.style) ? { style: cleanStr(args.style) } : {}),
            ...(sortRaw === "latest" || sortRaw === "random" ? { sort: sortRaw } : {}),
            limit,
          });
          return okResult({ ok: true, ...res });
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
        "按自然语言意图匹配并启动对应的 Loom 自动化工作流。",
        "Match a natural-language intent to a saved Loom workflow and run it.",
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
          "意图匹配并执行 Loom 工作流",
          "Match intent and execute Loom workflow",
        ),
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: pickLoomText(
                locale,
                `请先通过 loom_workflow_match_intent 匹配与「${args.intent || ""}」最相符的已保存工作流，检查其节点结构后执行并返回产出路径。`,
                `Use loom_workflow_match_intent to find the saved workflow that best matches "${args.intent || ""}", inspect its node graph, execute it, and return the output paths.`,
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
                `请调用 loom_inspiration_search 检索「${args.query || "现代极简"}」相关高分视觉灵感案例，挑选 2-3 个参考放回画布并说明可复用的版式结构。`,
                `Call loom_inspiration_search to find high-scoring visual inspiration for "${args.query || "modern minimalist"}", place 2-3 strong references back onto the canvas, and outline reusable layout patterns.`,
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
      const asset = getDesignSystemStore().get(id);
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

  return {
    listTools: () => [...DESIGNPOD_MCP_TOOLS],
    callTool,
    listResources,
    readResource,
    listPrompts,
    getPrompt,
    handleJsonRpc,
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
    close: () => rl.close(),
  };
}
