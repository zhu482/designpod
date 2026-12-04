import type { ConnectorTool } from "@opendesignbot/adapter-kit";

export const LOOM_TOOL_NAMES = [
  "loom_list_projects",
  "loom_read_canvas",
  "loom_read_file",
  "loom_write_file",
  "loom_upsert_canvas_card",
  "loom_edit_canvas",
  "loom_generate_artifact",
  "loom_manage_project",
  "loom_list_media_models",
  "loom_generate_media",
  "loom_search_library_assets",
  "loom_use_library_asset",
  "loom_save_library_asset",
  "loom_manage_library",
  "loom_design_system",
  "loom_web_design_kit",
  "loom_list_workflows",
  "loom_run_workflow",
  "loom_browser",
  "loom_browser_open",
  "loom_browser_snapshot",
  "loom_browser_act",
  "loom_browser_collect",
] as const;

/**
 * Built-in Loom infinite canvas, workspace file, and media generation tools.
 * Gives every Open DesignBot assistant direct read/write access to its active Loom canvas projects.
 */
export const loomTools: ConnectorTool[] = [
  {
    name: "loom_list_projects",
    description:
      "List all Loom infinite canvas projects (列出所有画布项目 / 项目列表) for this assistant (or group), including activeProjectId, card counts, and deliverable counts.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    readOnly: true,
  },
  {
    name: "loom_read_canvas",
    description:
      "Read the current (or specified) Loom project's infinite canvas state (nodes/cards, titles, linked files, project meta) and workspace files list.",
    inputSchema: {
      type: "object",
      properties: {
        project_id: {
          type: "string",
          description: "Optional Loom project ID. Omit to read the active project.",
        },
      },
      additionalProperties: false,
    },
    readOnly: true,
  },
  {
    name: "loom_read_file",
    description:
      "Read a text file from this assistant's Loom workspace (e.g. Markdown docs, HTML pages/presentations, storyboard JSON, reasoning JSON).",
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          minLength: 1,
          description: "Relative path inside the Loom workspace, e.g. 'docs/proposal.md'.",
        },
      },
      required: ["path"],
      additionalProperties: false,
    },
    readOnly: true,
  },
  {
    name: "loom_write_file",
    description:
      "Write a text/Markdown/HTML/JSON file into this assistant's Loom workspace, and automatically place or update a linked card on the active Loom canvas. IMPORTANT: Always emit `path` and `card_title` BEFORE `text` so the canvas immediately spawns a live generating card while content streams.",
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          minLength: 1,
          description:
            "Emit FIRST. Relative file path inside the Loom workspace (e.g. 'outputs/pages/pricing.html', 'outputs/presentations/pitch.html', 'sources/text/prd.md', 'outputs/sketches/map.reasoning.json').",
        },
        card_title: {
          type: "string",
          description:
            "Emit SECOND (before `text`). Concise, natural human-readable title for the canvas card (e.g. '产品发布会官网', 'Q4 增长复盘'); avoid bare filenames like 'pricing.html'.",
        },
        add_to_canvas: {
          type: "boolean",
          description:
            "If true (default), automatically place or update a card on the active Loom canvas pointing to this file.",
        },
        project_id: {
          type: "string",
          description: "Optional Loom project ID. Omit to target the active project.",
        },
        card_id: {
          type: "string",
          description: "Optional existing canvas node ID to update instead of creating a new card.",
        },
        text: {
          type: "string",
          description: "Emit LAST. Full text/HTML/Markdown/JSON content to write to the file.",
        },
      },
      required: ["path", "text"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_upsert_canvas_card",
    description:
      "Create or update a card directly on the active Loom infinite canvas (notes, documents, webpages, presentations, tables, images, videos, audio, clips, storyboards, or reasoning whiteboards). Emit `kind` and `title` first; pass `status: 'generating'` when pre-creating skeleton cards for multi-card batches.",
    inputSchema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: [
            "note",
            "document",
            "webpage",
            "presentation",
            "table",
            "image",
            "video",
            "audio",
            "clip",
            "storyboard",
            "reasoning",
          ],
          description: "Emit FIRST. Card type. Defaults to 'note' (or inferred from file_path).",
        },
        title: {
          type: "string",
          minLength: 1,
          description:
            "Emit SECOND. Concise, human-readable card title displayed on the canvas (avoid bare filenames).",
        },
        status: {
          type: "string",
          enum: ["generating", "done", "failed"],
          description: "Optional card lifecycle state. Use 'generating' to spawn a live skeleton card before filling content later.",
        },
        status_text: {
          type: "string",
          description: "Optional short progress label shown on the generating card (e.g. '正在设计网页…').",
        },
        file_path: {
          type: "string",
          description: "Optional workspace relative file path linked to this card.",
        },
        card_id: {
          type: "string",
          description: "Optional existing node ID to update. Omit to create a new card.",
        },
        project_id: {
          type: "string",
          description: "Optional Loom project ID. Omit to target the active project.",
        },
        x: { type: "number", description: "Optional canvas X coordinate." },
        y: { type: "number", description: "Optional canvas Y coordinate." },
        width: { type: "number", description: "Optional card width in px." },
        height: { type: "number", description: "Optional card height in px." },
        content: {
          type: "string",
          description: "Emit LAST. Inline text/Markdown body for note/document cards or summary text.",
        },
      },
      required: ["title"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_generate_media",
    description:
      "Generate or edit an image (including transparent cutout) or generate a video (t2v/i2v/first-last frames) using the configured Loom Media Service, save it into this assistant's Loom workspace, and place a live generating card onto the canvas immediately. When placing on canvas (`place_on_canvas !== false`), defaults to `wait: false` and returns `{ ok: true, pending: true, canvasCard }` immediately so the loading card appears right away while generating in the background (NEVER claim it is already finished, and never retry or poll in a loop — tell the user honestly it is generating on the canvas and link `[title](canvas:<projectId>/<nodeId>)`). Emit `kind` and `title` BEFORE `prompt`.",
    inputSchema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: ["image", "video"],
          description: "Emit FIRST. Whether to generate an 'image' or a 'video'.",
        },
        title: {
          type: "string",
          description:
            "Emit SECOND (before `prompt`). Concise, human-readable display title for the created canvas card (e.g. '夏日海滩主视觉').",
        },
        aspect_ratio: {
          type: "string",
          description: "Optional aspect ratio such as '1:1', '16:9', '9:16', '3:4', '4:3'.",
        },
        resolution: {
          type: "string",
          description:
            "Optional resolution such as '1K', '2K', '4K' for images or '720p', '1080p' for videos.",
        },
        length: {
          type: "integer",
          minimum: 1,
          maximum: 60,
          description: "Optional video duration in seconds (e.g. 3, 5, 8, 10, 15).",
        },
        operation: {
          type: "string",
          enum: ["generate", "cutout"],
          description: "Use 'cutout' for transparent-background cutout on supported image models.",
        },
        video_mode: {
          type: "string",
          enum: ["t2v", "i2v", "firstlast", "omni"],
          description: "Optional video generation mode. Pass 2 reference_images for 'firstlast'.",
        },
        model_id: {
          type: "string",
          description:
            "Optional specific media model ID from loom_list_media_models. Omit to use default.",
        },
        reference_images: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional workspace relative paths or confirmed personal-asset references (`personal-asset:<assetId>`).",
        },
        project_id: {
          type: "string",
          description: "Optional Loom project ID to associate with the generated asset.",
        },
        place_on_canvas: {
          type: "boolean",
          description: "Whether to place a card on the canvas (default true).",
        },
        wait: {
          type: "boolean",
          description:
            "Whether to wait for generation completion before returning (default false when placing on canvas so the loading card spawns immediately in parallel; default true when place_on_canvas=false).",
        },
        prompt: {
          type: "string",
          minLength: 1,
          description: "Emit AFTER `kind` and `title`. Detailed visual or motion generation prompt.",
        },
      },
      required: ["kind", "prompt"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_list_media_models",
    description:
      "List available image and video models (列出可用生图/视频模型、比例与分辨率) configured in Loom Media Service along with supported aspect ratios, resolutions, and durations.",
    inputSchema: {
      type: "object",
      properties: {
        surface: {
          type: "string",
          enum: ["image", "video", "all"],
          description: "Optional filter by media surface (default 'all').",
        },
      },
      additionalProperties: false,
    },
    readOnly: true,
  },
  {
    name: "loom_edit_canvas",
    description:
      "Perform surgical edits and layout/wiring operations on the Loom canvas: edit single presentation slides, patch webpage HTML snippets, update reasoning whiteboards, create/update storyboards or visual generator cards, move/delete/align/auto-layout cards, group/connect/pause edges, and trigger downstream refresh.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "update_slide",
            "patch_webpage",
            "add_storyboard",
            "update_storyboard",
            "update_visual",
            "update_reasoning",
            "move",
            "delete",
            "align",
            "auto_layout",
            "group",
            "rename_group",
            "ungroup",
            "connect",
            "disconnect",
            "pause_edge",
            "resume_edge",
            "refresh_downstream",
          ],
          description: "Canvas operation to execute.",
        },
        title: {
          type: "string",
          description: "Emit EARLY (right after `action`) when creating/updating cards, slides, storyboards, or visual cards.",
        },
        card_id: {
          type: "string",
          description:
            "Target card/node ID (used by surgical edits, move, delete, update_visual, refresh_downstream).",
        },
        project_id: {
          type: "string",
          description: "Optional Loom project ID. Omit to target the active project.",
        },
        file_path: {
          type: "string",
          description:
            "Optional linked workspace file path fallback when card_id has no projectFilePath.",
        },
        slide_action: {
          type: "string",
          enum: ["update", "add", "delete"],
          description: "Slide action for action='update_slide' (default 'update').",
        },
        slide_index: {
          type: "integer",
          minimum: 1,
          description: "1-based slide index for action='update_slide'.",
        },
        body_html: {
          type: "string",
          description: "HTML body content for the slide when slide_action is 'update' or 'add'.",
        },
        speaker_notes: {
          type: "string",
          description: "Speaker notes for the slide.",
        },
        find: {
          type: "string",
          description: "Exact HTML snippet to replace for action='patch_webpage'.",
        },
        replace: {
          type: "string",
          description: "Replacement HTML snippet for action='patch_webpage'.",
        },
        append_body: {
          type: "string",
          description: "HTML snippet to append before </body> for action='patch_webpage'.",
        },
        add_note: {
          type: "string",
          description: "Note text to append for action='update_reasoning'.",
        },
        markdown: {
          type: "string",
          description: "Full markdown summary override for action='update_reasoning'.",
        },
        aspect_ratio: {
          type: "string",
          enum: ["16:9", "9:16", "1:1", "4:3", "3:4"],
          description: "Storyboard aspect ratio.",
        },
        visual_style: {
          type: "string",
          description: "Storyboard visual style description.",
        },
        shots: {
          type: "array",
          items: { type: "object" },
          description: "Initial shots list for action='add_storyboard'.",
        },
        assets: {
          type: "array",
          items: { type: "object" },
          description: "Initial character/scene assets for action='add_storyboard'.",
        },
        storyboard_action: {
          type: "string",
          enum: ["update", "add", "delete", "upsert-asset"],
          description: "Sub-action for action='update_storyboard'.",
        },
        shot_index: {
          type: "integer",
          minimum: 1,
          description: "1-based shot index for action='update_storyboard'.",
        },
        shot_id: {
          type: "string",
          description: "Shot ID for action='update_storyboard'.",
        },
        shot: {
          type: "object",
          description:
            "Shot patch object ({ description, shotSize, cameraMovement, durationSec, dialogue, lighting, sound }).",
        },
        asset: {
          type: "object",
          description: "Character/scene asset object ({ id, kind, name, description }).",
        },
        prompt: {
          type: "string",
          description: "Prompt for action='update_visual'.",
        },
        negative_prompt: {
          type: "string",
          description: "Negative prompt for action='update_visual'.",
        },
        models: {
          type: "array",
          items: { type: "string" },
          description: "Model IDs for action='update_visual'.",
        },
        ratio: {
          type: "string",
          enum: ["1:1", "3:4", "4:3", "9:16", "16:9"],
          description: "Aspect ratio for action='update_visual'.",
        },
        resolution: {
          type: "string",
          enum: ["2K", "4K"],
          description: "Resolution for action='update_visual'.",
        },
        image_count: {
          type: "integer",
          minimum: 1,
          maximum: 4,
          description: "Output count for action='update_visual'.",
        },
        run: {
          type: "boolean",
          description: "If true, immediately queue execution for action='update_visual'.",
        },
        x: {
          type: "number",
          description: "Target X coordinate.",
        },
        y: {
          type: "number",
          description: "Target Y coordinate.",
        },
        card_ids: {
          type: "array",
          items: { type: "string" },
          description: "Card IDs for action='align' or action='group'.",
        },
        align_mode: {
          type: "string",
          enum: [
            "left",
            "center-x",
            "right",
            "top",
            "center-y",
            "bottom",
            "distribute-x",
            "distribute-y",
          ],
          description: "Alignment mode for action='align'.",
        },
        group_id: {
          type: "string",
          description: "Group ID for 'rename_group' or 'ungroup' (or explicit ID for 'group').",
        },
        name: {
          type: "string",
          description: "Group name for 'group' or 'rename_group'.",
        },
        from_card_id: {
          type: "string",
          description: "Source card ID for edge actions.",
        },
        to_card_id: {
          type: "string",
          description: "Target card ID for edge actions.",
        },
        edge_id: {
          type: "string",
          description: "Edge ID for pause_edge / resume_edge.",
        },
        only_stale: {
          type: "boolean",
          description: "When false, force-refresh all active downstream cards (default true).",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_manage_project",
    description:
      "Manage Loom canvas projects and project archives (项目管理、新建/切换/重命名/删除项目、简报 brief、待办 todo、决策、交付物): create, select, rename, or delete projects (only delete after explicit user confirmation), inspect or update brief/todos/decisions/stage, and mark or unmark finalized deliverables.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "create",
            "select",
            "rename",
            "delete",
            "get_meta",
            "update_meta",
            "mark_deliverable",
            "unmark_deliverable",
          ],
          description: "Project or archive action to execute.",
        },
        project_id: {
          type: "string",
          description:
            "Target project ID (required for select/rename/delete; optional for meta actions).",
        },
        title: {
          type: "string",
          description: "Project title for 'create' or 'rename'.",
        },
        stage: {
          type: "string",
          enum: ["brief", "explore", "review", "deliver", "archived"],
          description: "Project stage for action='update_meta'.",
        },
        goal: { type: "string", description: "Project brief goal." },
        audience: { type: "string", description: "Project brief audience." },
        style_notes: { type: "string", description: "Project brief style & constraint notes." },
        target_deliverables: {
          type: "array",
          items: { type: "string" },
          description: "Target deliverables list.",
        },
        add_todo: { type: "string", description: "Add a todo item text." },
        toggle_todo_id: { type: "string", description: "Toggle a todo item by ID." },
        remove_todo_id: { type: "string", description: "Remove a todo item by ID." },
        add_decision: {
          type: "object",
          properties: {
            summary: { type: "string" },
            kind: { type: "string", enum: ["decision", "conclusion", "avoid"] },
            source: {
              type: "string",
              enum: ["conversation", "canvas", "doc", "feedback", "manual"],
            },
            evidence_card_id: { type: "string" },
          },
          required: ["summary"],
          description: "Record an active decision, conclusion, or rule to avoid.",
        },
        update_decision_status: {
          type: "object",
          properties: {
            id: { type: "string" },
            status: { type: "string", enum: ["active", "deprecated"] },
          },
          required: ["id", "status"],
          description: "Deprecate or reactivate an existing decision.",
        },
        card_id: {
          type: "string",
          description: "Canvas card ID for mark_deliverable / unmark_deliverable.",
        },
        deliverable_note: {
          type: "string",
          description: "Optional note when marking a deliverable.",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_search_library_assets",
    description:
      "Search the user's Personal Library (创作资料库) for saved images, style references, documents, videos, prompts, and tagged assets. ONLY call when the user explicitly asks to search saved library assets or reuse prior materials — do NOT call speculatively before creating fresh webpages/PPTs/storyboards, and do NOT use this for Design Systems (use `loom_design_system` instead).",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          maxLength: 300,
          description:
            "Keywords, visual concepts, or style (Chinese & English supported), e.g. '胡桃木盖 咖啡杯 极简'.",
        },
        tags: {
          type: "array",
          items: { type: "string", minLength: 1, maxLength: 64 },
          maxItems: 8,
          description: "Optional entity or user tags to boost relevance.",
        },
        kind: {
          type: "string",
          enum: [
            "text",
            "script",
            "image",
            "video",
            "audio",
            "slides",
            "webpage",
            "motion",
            "file",
          ],
          description: "Optional asset category filter.",
        },
        only_current_agent: {
          type: "boolean",
          description: "When true, restrict search to assets created under this assistant.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 10,
          description: "Maximum results to return (1-10, default 5).",
        },
      },
      additionalProperties: false,
    },
    readOnly: true,
  },
  {
    name: "loom_use_library_asset",
    description:
      "Open a specific Personal Library asset by asset_id (returned from loom_search_library_assets), copy its file into this assistant's Loom workspace, and inspect its metadata, OCR text, and reverse-prompt.",
    inputSchema: {
      type: "object",
      properties: {
        asset_id: {
          type: "string",
          minLength: 1,
          maxLength: 128,
          description: "Target asset ID returned by loom_search_library_assets.",
        },
        stage_to_workspace: {
          type: "boolean",
          description: "Copy the asset file into this assistant's Loom workspace (default true).",
        },
        include_prompt: {
          type: "boolean",
          description: "Include saved reverse-prompt, tags, style, and OCR text (default true).",
        },
      },
      required: ["asset_id"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_save_library_asset",
    description:
      "Save an important deliverable or reference file from this assistant's Loom workspace into the user's Personal Library (保存到创作资料库 / 收藏素材) so it persists across projects and appears in the knowledge graph.",
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          minLength: 1,
          description: "Relative file path inside this assistant's Loom workspace.",
        },
        name: {
          type: "string",
          description: "Optional display name in the Personal Library.",
        },
        description: {
          type: "string",
          description: "Optional concise summary or creative note for the asset.",
        },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Optional tags for library filtering and graph indexing.",
        },
        parent_id: {
          type: "string",
          description: "Optional folder ID in Personal Library to place this saved asset into.",
        },
        space_id: {
          type: "string",
          description: "Optional Personal Library space ID.",
        },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_manage_library",
    description:
      "Organize Personal Library folders and asset metadata (资料库管理、文件夹列表/新建/移动/修改/删除): list_folders, create_folder, move_asset, update_asset, or delete_asset (requires confirmation).",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list_folders", "create_folder", "move_asset", "update_asset", "delete_asset"],
          description: "Library management action to perform.",
        },
        asset_id: {
          type: "string",
          description: "Target asset or folder ID for move_asset, update_asset, or delete_asset.",
        },
        name: {
          type: "string",
          description: "Folder name for create_folder, or updated display name for update_asset.",
        },
        parent_id: {
          type: ["string", "null"],
          description:
            "Parent folder ID for create_folder / move_asset. Pass null or empty string to move to root.",
        },
        space_id: {
          type: "string",
          description: "Optional Personal Library space ID.",
        },
        description: {
          type: "string",
          description: "Updated asset or folder description.",
        },
        style: {
          type: "string",
          description: "Updated visual or creative style notes.",
        },
        usage: {
          type: "string",
          description: "Updated recommended usage note.",
        },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Updated list of user tags.",
        },
        favorite: {
          type: "boolean",
          description: "Mark or unmark the asset as favorite.",
        },
        rating: {
          type: "integer",
          minimum: 0,
          maximum: 5,
          description: "Asset rating from 0 to 5.",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_design_system",
    description:
      "Manage Loom Design Assets (DESIGN.md v2.4): list/search official curated and user-extracted styles, read full DESIGN.md & tokens, extract a new design system from a URL or live logged-in browser session into '我的提取', import DESIGN.md, or update metadata/markdown.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list", "get", "extract_url", "extract_browser", "import_markdown", "patch"],
          description: "Design asset action to execute.",
        },
        asset_id: {
          type: "string",
          description: "Target design system ID (required for action='get' and 'patch').",
        },
        query: {
          type: "string",
          description: "Search keyword for action='list' (brand name, font, style, tag).",
        },
        source: {
          type: "string",
          enum: ["all", "preset", "custom"],
          description: "Filter for action='list': 'preset' (官方精选), 'custom' (我的提取), or 'all'.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          description: "Max items to return for action='list' (default 20).",
        },
        url: {
          type: "string",
          description: "Target http(s) URL for action='extract_url'.",
        },
        session_id: {
          type: "string",
          description: "Live browser session ID for action='extract_browser'.",
        },
        capture_mode: {
          type: "string",
          enum: ["quick", "deep"],
          description: "Extraction depth ('quick' default, or 'deep').",
        },
        name: {
          type: "string",
          description: "Optional custom display name.",
        },
        description: {
          type: "string",
          description: "Optional description for action='patch'.",
        },
        markdown: {
          type: "string",
          description: "Full DESIGN.md markdown for action='import_markdown' or 'patch'.",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_web_design_kit",
    description:
      "Loom Web Design asset & visual QA toolkit (网页设计工具箱、网页审计 audit、字体搭配、图标库、生图能力检查): query curated Chinese/Latin open-source webfont pairings (list_fonts), inspect the 6 distinct open-source icon families with auto-hydration syntax (list_icons), check if enterprise image generation is ready (check_image_capability), or run headless Chromium desktop/mobile visual & geometry audit on a generated HTML webpage (audit_webpage).",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list_fonts", "list_icons", "check_image_capability", "audit_webpage"],
          description: "Web design toolkit action to execute.",
        },
        query: {
          type: "string",
          description: "Optional keyword for action='list_fonts'.",
        },
        mood: {
          type: "string",
          enum: ["tech-dark", "modern-saas", "editorial-serif", "humanist-warm", "swiss-finance", "creative-brand"],
          description: "Optional aesthetic mood filter for action='list_fonts'.",
        },
        language: {
          type: "string",
          enum: ["zh-CN", "latin", "mono"],
          description: "Optional language filter for action='list_fonts'.",
        },
        file_path: {
          type: "string",
          description: "Workspace relative HTML file path for action='audit_webpage' (e.g. 'outputs/pages/landing.html').",
        },
        capture_screenshots: {
          type: "boolean",
          description: "Whether to save full-page desktop/mobile PNG screenshots during audit_webpage (default true).",
        },
        check_mobile: {
          type: "boolean",
          description: "Whether to also audit 390×844 mobile viewport (default true).",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
    readOnly: true,
  },
  {
    name: "loom_list_workflows",
    description:
      "List available Loom creative workflows (列出工作流 / 查看工作流节点与运行记录) in this space, or inspect a single workflow's nodes, edges, and recent runs when workflow_id is provided.",
    inputSchema: {
      type: "object",
      properties: {
        workflow_id: {
          type: "string",
          description: "Optional workflow ID to inspect full graph structure and recent runs.",
        },
      },
      additionalProperties: false,
    },
    readOnly: true,
  },
  {
    name: "loom_run_workflow",
    description:
      "Start a Loom workflow run (运行工作流 / 查询工作流执行状态与产物) and optionally wait up to wait_ms for completion, or check the live status and outputs of an existing workflow run.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["start", "status"],
          description: "Workflow action (default 'start').",
        },
        workflow_id: {
          type: "string",
          description: "Workflow ID to start when action='start'.",
        },
        run_id: {
          type: "string",
          description: "Workflow run ID to inspect when action='status'.",
        },
        trigger_input: {
          type: "string",
          description: "Optional trigger brief or input payload for action='start'.",
        },
        project_id: {
          type: "string",
          description: "Optional Loom project ID to associate with workflow outputs.",
        },
        wait_ms: {
          type: "integer",
          minimum: 0,
          maximum: 25000,
          description: "Optional max milliseconds to wait for completion (0-25000, default 12000).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "loom_generate_artifact",
    description:
      "One-stop parallel generator for HTML webpages, 16:9 HTML presentations, and stories/long Markdown documents on the Loom canvas. Immediately spawns a live loading card on the canvas and starts background generation, returning immediately (`pending: true`) by default so you can write chat copy/explanations in parallel while the card loads and auto-updates in-place.",
    inputSchema: {
      type: "object",
      properties: {
        format: {
          type: "string",
          enum: ["webpage", "presentation", "document"],
          description: "Target format: 'webpage' for interactive HTML pages, 'presentation' for 16:9 slide decks, 'document' for stories/PRDs/articles.",
        },
        title: {
          type: "string",
          description: "Concise natural human-readable title for the canvas card (e.g. '2026 新品发布会官网', 'Q4 增长复盘演示', '雨停的那一站').",
        },
        prompt: {
          type: "string",
          minLength: 1,
          description: "Detailed creative brief, story/doc outline, sections/slides outline, style direction, or revision instructions.",
        },
        slides: {
          type: "integer",
          minimum: 2,
          maximum: 30,
          description: "Optional slide count for 'presentation' format (default 6-8 slides).",
        },
        design_system_id: {
          type: "string",
          description: "Optional DESIGN.md asset ID to enforce brand palette, typography, and surface craft (for webpage/presentation).",
        },
        media_tier: {
          type: "string",
          enum: ["auto", "code-only", "image-only", "full-media"],
          description:
            "Optional capability tier override: 'auto' (default) probes configured image/video models automatically; 'code-only' skips image/video generation for instant pure-code physical craft; 'image-only' caps at bespoke images without generating video; 'full-media' enables real video generation (when configured).",
        },
        images: {
          type: "array",
          maxItems: 3,
          description:
            "Optional 1–3 bespoke images to generate in parallel in the background and embed directly into this webpage/presentation as real local URLs. Pass image briefs HERE instead of calling loom_generate_media beforehand so the loading webpage card spawns on Turn 1 immediately.",
          items: {
            type: "object",
            properties: {
              slot: {
                type: "string",
                description: "Short slot label indicating where the image goes (e.g. 'hero', 'section-1', 'gallery-2').",
              },
              prompt: {
                type: "string",
                minLength: 1,
                description: "Concrete visual photography or illustration prompt for this image.",
              },
              aspect_ratio: {
                type: "string",
                description: "Optional aspect ratio (e.g. '16:9', '4:3', '3:4', '1:1'). Defaults to '16:9'.",
              },
              role: {
                type: "string",
                enum: ["subject", "atmosphere"],
                description:
                  "Optional visual role: 'atmosphere' generates a pure text-free breathing light/bokeh/volumetric backdrop engineered to sit behind translucent glass UI and display typography; 'subject' (default) frames a clean editorial subject with text safe-zones.",
              },
            },
            required: ["prompt"],
            additionalProperties: false,
          },
        },
        videos: {
          type: "array",
          maxItems: 2,
          description:
            "Optional 1–2 bespoke videos to generate in parallel in the background and embed into this webpage/presentation (auto-extracts first-frame poster JPEG, plus ffmpeg scroll-scrub frame sequence when role='scroll-scrub'). Only pass videos when the user asked for video or confirmed full-media tier (takes ~2 min).",
          items: {
            type: "object",
            properties: {
              slot: {
                type: "string",
                description: "Short slot label indicating where the video goes (e.g. 'hero', 'showcase').",
              },
              prompt: {
                type: "string",
                minLength: 1,
                description: "Concrete cinematography prompt (zero text, zero watermarks, zero neon purple/blue glow).",
              },
              aspect_ratio: {
                type: "string",
                description: "Optional aspect ratio (defaults to '16:9').",
              },
              duration: {
                type: "integer",
                minimum: 3,
                maximum: 15,
                description: "Optional video duration in seconds (default 6).",
              },
              role: {
                type: "string",
                enum: ["ambient-loop", "scroll-scrub"],
                description:
                  "'ambient-loop' (default) plays a serene looping background video with poster; 'scroll-scrub' unpacks frames via ffmpeg for smooth 60fps scroll-driven Canvas scrubbing plus raw MP4 toggle.",
              },
            },
            required: ["prompt"],
            additionalProperties: false,
          },
        },
        card_id: {
          type: "string",
          description: "Optional existing canvas card ID to regenerate or revise in-place.",
        },
        source_path: {
          type: "string",
          description: "Optional existing workspace file path to revise in-place.",
        },
        output_path: {
          type: "string",
          description: "Optional output path inside the workspace. Omit to auto-name cleanly.",
        },
        project_id: {
          type: "string",
          description: "Optional Loom project ID. Omit to target the active project.",
        },
        wait: {
          type: "boolean",
          description: "Default false (returns immediately while the card loads in background so you can write chat copy in parallel). Set true only if a follow-up tool in this same turn needs the finished file.",
        },
      },
      required: ["format", "prompt"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_browser",
    description:
      "Unified built-in Loom canvas browser tool. Supports action='open' (navigate/create browser card), action='snapshot' (inspect URL/title/DOM/interactive elements), action='act' (click/type/scroll/back/forward/reload/wait), and action='collect' (save screenshot/text/images to canvas or workspace).",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["open", "snapshot", "act", "collect"],
          description: "Browser operation to run.",
        },
        url: {
          type: "string",
          description: "For action='open': target http/https URL or search query.",
        },
        node_id: {
          type: "string",
          description: "Optional existing canvas browser node ID.",
        },
        session_id: {
          type: "string",
          description: "Optional explicit browser session ID (e.g. 'collector' or 'node-<nodeId>').",
        },
        mode: {
          type: "string",
          description: "For action='open': 'desktop' | 'mobile'. For action='collect': 'screenshot' | 'text' | 'images'.",
        },
        project_id: {
          type: "string",
          description: "Optional Loom canvas project ID.",
        },
        place_on_canvas: {
          type: "boolean",
          description: "For action='open': whether to place/update the browser node on canvas (default true).",
        },
        actions: {
          type: "array",
          description: "For action='act': ordered browser actions (click, type, press, scroll, back, forward, reload, wait).",
          items: {
            type: "object",
            additionalProperties: true,
          },
        },
        image_urls: {
          type: "array",
          items: { type: "string" },
          description: "For action='collect' with mode='images': specific image URLs to save.",
        },
        max_images: {
          type: "integer",
          minimum: 1,
          maximum: 12,
          description: "For action='collect' with mode='images': max images to save (default 6).",
        },
        title: {
          type: "string",
          description: "For action='collect': optional title for the collected card/file.",
        },
        add_to_canvas: {
          type: "boolean",
          description: "For action='collect': whether to place collected result on canvas (default true).",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_browser_open",
    description:
      "Open a URL in a live built-in Loom canvas browser node (or create a new browser node on the canvas). The user sees the live page in real time and can co-control it with you.",
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Target http/https URL or search query to open.",
        },
        node_id: {
          type: "string",
          description: "Optional existing canvas browser node ID to control. Omit to create a new browser node on the canvas.",
        },
        session_id: {
          type: "string",
          description: "Optional explicit browser session ID (e.g. 'collector' for the side collector tab or 'node-<nodeId>').",
        },
        mode: {
          type: "string",
          enum: ["desktop", "mobile"],
          description: "Viewport mode (default 'desktop').",
        },
        project_id: {
          type: "string",
          description: "Optional Loom canvas project ID.",
        },
        place_on_canvas: {
          type: "boolean",
          description: "Whether to place/update the browser node on the canvas (default true).",
        },
      },
      required: ["url"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_browser_snapshot",
    description:
      "Capture a compact interactive accessibility snapshot (@e1, @e2 refs) of a Loom browser node or collector session so you can click, fill, or inspect elements accurately.",
    inputSchema: {
      type: "object",
      properties: {
        node_id: {
          type: "string",
          description: "Canvas browser node ID (matches session 'node-<nodeId>').",
        },
        session_id: {
          type: "string",
          description: "Optional explicit session ID (defaults to 'collector' if node_id is omitted).",
        },
        interactive: {
          type: "boolean",
          description: "Only include interactive elements (default true).",
        },
      },
      additionalProperties: false,
    },
    readOnly: true,
  },
  {
    name: "loom_browser_act",
    description:
      "Perform an interactive action on a live Loom browser node (click, fill, type, press, scroll, wait) using @ref targets from loom_browser_snapshot or CSS selectors.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["click", "fill", "type", "press", "scroll", "wait"],
          description: "Action to perform on the active page.",
        },
        target: {
          type: "string",
          description: "Element ref (e.g. '@e1' or 'e1') or CSS selector for click/fill/type/wait.",
        },
        text: {
          type: "string",
          description: "Text to enter for fill/type.",
        },
        key: {
          type: "string",
          description: "Key name (e.g. 'Enter', 'Tab', 'Escape') for press.",
        },
        direction: {
          type: "string",
          enum: ["up", "down", "left", "right"],
          description: "Scroll direction for scroll (default 'down').",
        },
        amount: {
          type: "number",
          description: "Scroll distance in pixels (default 600).",
        },
        ms: {
          type: "number",
          description: "Milliseconds to wait for wait action.",
        },
        node_id: {
          type: "string",
          description: "Canvas browser node ID.",
        },
        session_id: {
          type: "string",
          description: "Optional explicit browser session ID.",
        },
        project_id: {
          type: "string",
          description: "Optional Loom canvas project ID.",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_browser_collect",
    description:
      "Collect assets from a live Loom browser node directly onto the canvas: capture a screenshot as an image card, extract webpage text as a text card, or discover and save webpage images as canvas image cards.",
    inputSchema: {
      type: "object",
      properties: {
        mode: {
          type: "string",
          enum: ["screenshot", "text", "images"],
          description: "What to collect from the active browser page.",
        },
        node_id: {
          type: "string",
          description: "Canvas browser node ID.",
        },
        session_id: {
          type: "string",
          description: "Optional explicit browser session ID.",
        },
        project_id: {
          type: "string",
          description: "Optional Loom canvas project ID.",
        },
        title: {
          type: "string",
          description: "Optional title for the created canvas card.",
        },
        full_page: {
          type: "boolean",
          description: "Capture full scrollable page when mode='screenshot' (default false).",
        },
        image_urls: {
          type: "array",
          items: { type: "string" },
          description: "Specific image URLs to download and add to canvas when mode='images'.",
        },
        max_images: {
          type: "integer",
          minimum: 0,
          maximum: 8,
          description: "Auto-save up to N top images onto the canvas when mode='images' (0 = list only).",
        },
        add_to_canvas: {
          type: "boolean",
          description: "Whether to add collected items as cards on the canvas (default true).",
        },
      },
      required: ["mode"],
      additionalProperties: false,
    },
  },
];
