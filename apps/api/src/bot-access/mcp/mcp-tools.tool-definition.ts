import { THREAD_MESSAGE_TEXT_MAX_LENGTH } from "@designpod/contracts";
import * as z from "zod";

/** The longest one delegated bot tool call waits; past it, designpod_get_task picks up where it left off. */
export const MAX_TOOL_WAIT_SECONDS = 600;
export const DEFAULT_TOOL_WAIT_SECONDS = 60;

const spaceIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .optional()
  .describe(
    "Target Space ID (defaults to your primary Space; call designpod_workspace first if unsure).",
  );

const agentIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .optional()
  .describe("Target DesignPod assistant/bot ID (defaults to the first bot in the Space).");

const shortWaitSecondsSchema = z
  .number()
  .int()
  .min(0)
  .max(120)
  .optional()
  .describe(
    "Seconds to wait for completion before returning an async handle (0 returns immediately).",
  );

const botWaitSecondsSchema = z
  .number()
  .int()
  .min(0)
  .max(MAX_TOOL_WAIT_SECONDS)
  .optional()
  .describe(
    "Seconds to wait for the DesignPod assistant to finish or ask a question before returning. Default 60; 0 returns immediately.",
  );

const botMessageSchema = z.string().trim().min(1).max(THREAD_MESSAGE_TEXT_MAX_LENGTH);

export type DesignPodMcpToolName = keyof typeof DESIGNPOD_MCP_TOOLS;

/**
 * 12 curated DesignPod MCP tools across 4 pillars:
 * 1) Design Brain: designpod_inspiration, designpod_design_system, designpod_library
 * 2) Visual Workbench: designpod_workspace, designpod_canvas_read, designpod_canvas_write
 * 3) Multimodal & Automation: designpod_media, designpod_workflow_read, designpod_workflow_run
 * 4) Specialist Bot Delegation: designpod_delegate_task, designpod_get_task, designpod_reply_task
 */
export const DESIGNPOD_MCP_TOOLS = {
  designpod_workspace: {
    title: "Inspect DesignPod workspace",
    description:
      "Read-only discovery tool for DesignPod: list_spaces (accessible Spaces), list_projects (canvas projects in a Space), list_bots (available DesignPod design assistants), diagnostics (configured media models, defaults & asset counts). Call this first when switching Spaces or checking model readiness.",
    inputSchema: {
      action: z
        .enum(["list_spaces", "list_projects", "list_bots", "diagnostics"])
        .describe("Workspace inspection action."),
      space_id: spaceIdSchema,
      agent_id: agentIdSchema,
    },
    annotations: {
      title: "Inspect DesignPod workspace",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },

  designpod_canvas_read: {
    title: "Read DesignPod canvas",
    description:
      "Read-only access to the active (or named) DesignPod canvas project: overview (cards, organization groups, linked files, active DESIGN.md binding), get_card (card detail, inline/linked content, optional visual preview image), read_file (UTF-8 workspace file with offset pagination).",
    inputSchema: {
      action: z.enum(["overview", "get_card", "read_file"]).describe("Canvas read action."),
      space_id: spaceIdSchema,
      agent_id: agentIdSchema,
      project_id: z
        .string()
        .trim()
        .min(1)
        .max(128)
        .optional()
        .describe("Canvas project ID (defaults to the active project)."),
      kind: z.string().optional().describe("Optional card kind filter for overview."),
      query: z.string().optional().describe("Optional keyword filter for overview."),
      card_id: z.string().optional().describe("Target card ID for get_card."),
      design_system_id: z
        .string()
        .optional()
        .describe("Bound canvas design-system ID for get_card."),
      path: z.string().optional().describe("Workspace-relative file path for read_file."),
      offset: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe("Character offset for paginated read_file (default 0)."),
      max_chars: z
        .number()
        .int()
        .min(500)
        .max(60_000)
        .optional()
        .describe("Maximum characters to return for read_file (default 60000)."),
      include_content: z
        .boolean()
        .optional()
        .describe("Include linked/inline card content on get_card (default true)."),
      include_preview_image: z
        .boolean()
        .optional()
        .describe("When reading an image card, also attach a compact visual ImageContent preview."),
      include_raw_state: z
        .boolean()
        .optional()
        .describe(
          "Include raw canvas state JSON on overview (default false; keep false unless debugging).",
        ),
    },
    annotations: {
      title: "Read DesignPod canvas",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },

  designpod_canvas_write: {
    title: "Write to DesignPod canvas",
    description:
      "Write deliverables onto the live DesignPod canvas (synced in real time to open desktop/web sessions): write_file(path, text), upsert_card(title, kind?, content?, file_path?), group(card_ids?|rows?, group_layout?='free'|'table', name?, group_id?), ungroup(group_id).",
    inputSchema: {
      action: z
        .enum(["write_file", "upsert_card", "group", "ungroup"])
        .describe("Canvas write action."),
      space_id: spaceIdSchema,
      agent_id: agentIdSchema,
      project_id: z
        .string()
        .trim()
        .min(1)
        .max(128)
        .optional()
        .describe("Target canvas project ID (defaults to active project)."),
      path: z.string().optional().describe("Workspace-relative file path for write_file."),
      text: z.string().optional().describe("UTF-8 content for write_file."),
      title: z.string().optional().describe("Card display title for upsert_card."),
      kind: z
        .enum(["note", "document", "table", "webpage", "presentation"])
        .optional()
        .describe("Card kind for upsert_card (default 'note')."),
      content: z.string().optional().describe("Inline text/HTML/Markdown content for upsert_card."),
      file_path: z.string().optional().describe("Workspace-relative file path linked to the card."),
      group_id: z.string().optional().describe("Existing group ID to update or ungroup."),
      name: z.string().optional().describe("Group display title."),
      card_ids: z
        .array(z.string())
        .optional()
        .describe("Member card IDs for free or table grouping."),
      group_layout: z
        .enum(["free", "table"])
        .optional()
        .describe("Use 'table' for ordered matrices, comparisons, or sequential deliverables."),
      rows: z
        .array(z.array(z.string()))
        .optional()
        .describe("Ordered rows of card IDs for group_layout='table'."),
    },
    annotations: {
      title: "Write to DesignPod canvas",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },

  designpod_inspiration: {
    title: "Search DesignPod inspiration & motion library",
    description:
      "Strictly read-only search across DesignPod's Public Inspiration Center: get_schema, search_gallery, similar_gallery, get_gallery_item, search_web (web/mobile/B2B UI references), search_dataviz, search_slides, search_motion (lossless cross-medium motion blocks), get_motion (full templateHtml + slots + tokens), get_motion_facets, search_design_systems (official presets), and get_design_system (official preset).",
    inputSchema: {
      action: z
        .enum([
          "get_schema",
          "search_gallery",
          "similar_gallery",
          "get_gallery_item",
          "search_web",
          "search_dataviz",
          "search_slides",
          "search_motion",
          "get_motion",
          "get_motion_facets",
          "search_design_systems",
          "get_design_system",
        ])
        .describe("Read-only public inspiration action."),
      q: z.string().optional().describe("Search keyword."),
      query: z.string().optional().describe("Alias search keyword."),
      mode: z.enum(["gallery", "ai_reference", "search", "anchor_set"]).optional(),
      seed_id: z.string().optional().describe("Seed visual gallery item ID for similar_gallery."),
      item_id: z.string().optional().describe("Target item ID for get_gallery_item or get_motion."),
      asset_id: z.string().optional().describe("Official preset design system ID."),
      search_id: z.string().optional().describe("Optional searchId for telemetry linkage."),
      medium: z
        .enum(["web", "slides", "video"])
        .optional()
        .describe("Target medium filter for search_motion."),
      driver: z
        .string()
        .optional()
        .describe("Motion driver filter (e.g. scroll, hover, auto, progress)."),
      target: z.string().optional().describe("Optional render target when calling get_motion."),
      domain: z.string().optional(),
      purpose: z.string().optional(),
      style: z.string().optional(),
      aspect: z.string().optional(),
      tone: z.enum(["all", "light", "dark"]).optional(),
      hue: z.string().optional(),
      color_hue: z
        .enum(["neutral", "blue", "purple", "green", "red", "orange", "yellow"])
        .optional(),
      layout: z.string().optional(),
      font_style: z.enum(["sans", "geometric", "serif"]).optional(),
      density: z.string().optional(),
      skeleton: z.string().optional(),
      has_text: z.enum(["all", "yes", "no"]).optional(),
      angle: z.string().optional(),
      exclude_words: z.array(z.string()).optional(),
      colors: z
        .array(
          z.object({
            hex: z.string(),
            pct: z.number().optional(),
          }),
        )
        .optional(),
      mix_alpha: z.number().optional(),
      same_domain: z.boolean().optional(),
      platform: z.enum(["all", "web", "mobile"]).optional(),
      web_scope: z.enum(["all", "full-site", "section", "b-end"]).optional(),
      industry: z.string().optional(),
      category: z.string().optional(),
      scope: z.enum(["all", "full-site", "module"]).optional(),
      carrier: z.enum(["all", "live-page", "screenshot"]).optional(),
      sort: z.enum(["latest", "random"]).optional(),
      limit: z
        .number()
        .int()
        .min(1)
        .max(40)
        .optional()
        .describe("Max results (default 12, max 40)."),
    },
    annotations: {
      title: "Search DesignPod inspiration & motion library",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },

  designpod_design_system: {
    title: "Manage DESIGN.md design systems",
    description:
      "First-class DESIGN.md V7.7 manager: list (personal and/or official design systems), get (full DESIGN.md Markdown + metadata), adopt (copy an official preset into the Space's Personal Library), save (import or save custom DESIGN.md Markdown), extract_from_url (capture and extract a full V7.7 DESIGN.md spec from a public website URL).",
    inputSchema: {
      action: z
        .enum(["list", "get", "adopt", "save", "extract_from_url"])
        .describe("Design system action."),
      space_id: spaceIdSchema,
      scope: z
        .enum(["all", "personal", "official"])
        .optional()
        .describe("Filter scope for action='list' (default 'all')."),
      asset_id: z.string().optional().describe("Design system ID for get or adopt."),
      query: z.string().optional().describe("Keyword filter for list."),
      tone: z.enum(["all", "light", "dark"]).optional(),
      color_hue: z
        .enum(["neutral", "blue", "purple", "green", "red", "orange", "yellow"])
        .optional(),
      domain: z.string().optional(),
      style: z.string().optional(),
      layout: z.string().optional(),
      font_style: z.enum(["sans", "geometric", "serif"]).optional(),
      name: z.string().optional().describe("Name for save, adopt, or extract_from_url."),
      markdown: z.string().optional().describe("Full DESIGN.md Markdown body for action='save'."),
      source: z.string().optional().describe("Optional source attribution for action='save'."),
      url: z.string().url().optional().describe("Public http(s) website URL for extract_from_url."),
      capture_mode: z
        .enum(["quick", "deep"])
        .optional()
        .describe("Capture depth for extract_from_url (default 'deep' V7.7 full spec)."),
      tags: z.array(z.string()).optional().describe("Tags for save."),
      limit: z.number().int().min(1).max(50).optional(),
    },
    annotations: {
      title: "Manage DESIGN.md design systems",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },

  designpod_library: {
    title: "Manage Personal Asset Library",
    description:
      "Manage a Space's Personal Asset Library (brand logos, images, HTML pages, briefs, folders): overview, search, get (metadata, reverse-prompt & optional ImageContent preview), use (stage into canvas workspace), save (archive a workspace file into library), create_folder, move_asset, update_asset, delete_asset.",
    inputSchema: {
      action: z
        .enum([
          "overview",
          "search",
          "get",
          "use",
          "save",
          "create_folder",
          "move_asset",
          "update_asset",
          "delete_asset",
        ])
        .describe("Personal Library action."),
      space_id: spaceIdSchema,
      agent_id: agentIdSchema,
      library_space_id: z
        .string()
        .optional()
        .describe("Optional sub-collection space ID inside the Personal Library."),
      query: z.string().optional().describe("Search keyword."),
      tags: z.array(z.string()).optional().describe("Filter or update tags."),
      kind: z
        .string()
        .optional()
        .describe("Filter by asset kind (image, video, text, webpage, slides, etc.)."),
      asset_id: z.string().optional().describe("Target asset or folder ID."),
      path: z.string().optional().describe("Workspace-relative file path for action='save'."),
      name: z.string().optional().describe("Display or folder name."),
      description: z.string().optional().describe("Asset or folder description."),
      parent_id: z
        .string()
        .nullable()
        .optional()
        .describe("Parent folder ID, or null to move to library root."),
      folder_id: z.string().optional().describe("Folder ID filter (or 'root')."),
      stage_to_workspace: z
        .boolean()
        .optional()
        .describe("Copy asset into workspace on action='use' (default true)."),
      include_prompt: z
        .boolean()
        .optional()
        .describe("Include AI prompt/tags/OCR metadata on get/use (default true)."),
      include_preview_image: z
        .boolean()
        .optional()
        .describe("Attach a compact ImageContent preview when inspecting an image asset."),
      limit: z.number().int().min(1).max(40).optional(),
    },
    annotations: {
      title: "Manage Personal Asset Library",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
  },

  designpod_media: {
    title: "Generate & inspect visual media",
    description:
      "DesignPod Multimodal Media Engine (reusing your configured BYOK/local models): list_models (ready image/video/music models), generate_image (text-to-image, reference-image generation, or transparent background cutout; supports wait_seconds and optional inline ImageContent preview), edit_image (image-to-image refinement or cutout), get_task (check status & output file), list_tasks.",
    inputSchema: {
      action: z
        .enum(["list_models", "generate_image", "edit_image", "get_task", "list_tasks"])
        .describe("Media action."),
      space_id: spaceIdSchema,
      agent_id: agentIdSchema,
      project_id: z.string().optional().describe("Optional canvas project ID."),
      surface: z
        .enum(["image", "video", "music", "all"])
        .optional()
        .describe("Modality filter for list_models (default 'all')."),
      prompt: z.string().optional().describe("Visual generation or editing prompt."),
      model: z
        .string()
        .optional()
        .describe("Optional model ID (defaults to configured default image model)."),
      aspect: z
        .enum(["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"])
        .optional()
        .describe("Image aspect ratio (e.g. '16:9', '1:1', '3:4')."),
      resolution: z.enum(["1K", "2K", "4K"]).optional().describe("Target resolution tier."),
      operation: z
        .enum(["generate", "cutout"])
        .optional()
        .describe("Set 'cutout' for transparent PNG background removal / subject cutout."),
      reference_image: z
        .string()
        .optional()
        .describe(
          "Single workspace-relative reference image path or URL for edit_image / image-to-image.",
        ),
      reference_images: z
        .array(z.string())
        .max(6)
        .optional()
        .describe("Up to 6 workspace-relative reference image paths or URLs."),
      output_path: z
        .string()
        .optional()
        .describe("Optional workspace-relative output path for the generated image."),
      task_id: z.string().optional().describe("Media task ID for get_task."),
      wait_seconds: shortWaitSecondsSchema,
      include_preview_image: z
        .boolean()
        .optional()
        .describe(
          "When the task finishes with an image, attach a compact ImageContent preview (default true).",
        ),
      limit: z.number().int().min(1).max(40).optional().describe("Max tasks for list_tasks."),
    },
    annotations: {
      title: "Generate & inspect visual media",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },

  designpod_workflow_read: {
    title: "Inspect DesignPod workflows",
    description:
      "Read-only access to saved DesignPod automation workflows and runs: list (all workflows in Space), get (workflow graph & trigger schema), match_intent (find the best workflow for a natural-language goal), get_run (inspect execution progress, node outputs, or pending approvals).",
    inputSchema: {
      action: z.enum(["list", "get", "match_intent", "get_run"]).describe("Workflow read action."),
      space_id: spaceIdSchema,
      workflow_id: z.string().optional().describe("Workflow ID for action='get'."),
      intent: z.string().optional().describe("Natural-language goal for action='match_intent'."),
      run_id: z.string().optional().describe("Workflow run ID for action='get_run'."),
    },
    annotations: {
      title: "Inspect DesignPod workflows",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },

  designpod_workflow_run: {
    title: "Run or cancel a DesignPod workflow",
    description:
      "Execute a saved DesignPod workflow pipeline or cancel a running execution: run(workflow_id, trigger_input?, wait_seconds?), cancel(run_id). Use designpod_workflow_read(action='get_run') to inspect ongoing progress.",
    inputSchema: {
      action: z.enum(["run", "cancel"]).describe("Workflow execution action."),
      space_id: spaceIdSchema,
      agent_id: agentIdSchema,
      workflow_id: z
        .string()
        .optional()
        .describe("Workflow ID to execute (required for action='run')."),
      trigger_input: z
        .string()
        .optional()
        .describe("Input text/brief passed to the workflow's trigger node."),
      run_id: z.string().optional().describe("Run ID to cancel (required for action='cancel')."),
      wait_seconds: shortWaitSecondsSchema,
    },
    annotations: {
      title: "Run or cancel a DesignPod workflow",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },

  designpod_delegate_task: {
    title: "Delegate a full design task to a DesignPod assistant",
    description:
      "Hand end-to-end creative work (interactive webpages, 16:9 PPTX slide decks, brand campaigns, visual QA, video timelines) to a DesignPod design assistant. Assistants keep their own conversation and canvas context. Long work keeps running asynchronously; poll with designpod_get_task or answer questions with designpod_reply_task.",
    inputSchema: {
      bot: z
        .string()
        .trim()
        .min(1)
        .max(200)
        .describe(
          "The DesignPod assistant's ID or exact name (call designpod_workspace(action='list_bots') to list).",
        ),
      message: botMessageSchema.describe("Clear creative brief or task instruction."),
      wait_seconds: botWaitSecondsSchema,
    },
    annotations: {
      title: "Delegate a full design task to a DesignPod assistant",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },

  designpod_get_task: {
    title: "Check a delegated DesignPod task",
    description:
      "Read a delegated assistant task's current status (working, needs_input, completed, failed, cancelled) and outputs so far. Supports waiting up to wait_seconds for completion.",
    inputSchema: {
      task_id: z
        .string()
        .trim()
        .min(1)
        .max(200)
        .describe("Task ID returned by designpod_delegate_task."),
      wait_seconds: botWaitSecondsSchema,
    },
    annotations: {
      title: "Check a delegated DesignPod task",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },

  designpod_reply_task: {
    title: "Reply to a delegated DesignPod task",
    description:
      "Send a follow-up message to an active or waiting (needs_input) DesignPod assistant task to answer questions, approve creative direction, or request revisions.",
    inputSchema: {
      task_id: z.string().trim().min(1).max(200).describe("Task ID to continue."),
      message: botMessageSchema.describe("Follow-up answer, feedback, or revision request."),
      wait_seconds: botWaitSecondsSchema,
    },
    annotations: {
      title: "Reply to a delegated DesignPod task",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
  },
} as const;

export const READONLY_MCP_TOOL_NAMES: ReadonlySet<DesignPodMcpToolName> = new Set([
  "designpod_workspace",
  "designpod_canvas_read",
  "designpod_inspiration",
  "designpod_workflow_read",
  "designpod_get_task",
]);
