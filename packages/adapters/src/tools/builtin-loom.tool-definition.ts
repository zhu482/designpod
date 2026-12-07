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
  "loom_save_workflow",
  "loom_run_workflow",
  "loom_browser",
  "loom_browser_open",
  "loom_browser_snapshot",
  "loom_browser_act",
  "loom_browser_collect",
  "loom_user_chrome",
  "loom_export_artifact",
  "loom_edit_clip",
  "loom_card_tools",
  "loom_media_tasks",
  "loom_inspiration",
  "loom_bot_skills",
  "loom_skill_marketplace",
  "loom_import_figma",
  "loom_notification",
  "loom_habits",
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
          description:
            "Optional card lifecycle state. Use 'generating' to spawn a live skeleton card before filling content later.",
        },
        status_text: {
          type: "string",
          description:
            "Optional short progress label shown on the generating card (e.g. '正在设计网页…').",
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
          description:
            "Emit LAST. Inline text/Markdown body for note/document cards or summary text.",
        },
      },
      required: ["title"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_generate_media",
    description:
      "Generate or edit an image (including transparent cutout), generate a video (t2v/i2v/first-last frames), or compose music/sound effects using the configured Loom Media Service and save it into this assistant's Loom workspace. For image/video when placing on canvas (`place_on_canvas !== false`), defaults to `wait: false` and returns `{ ok: true, pending: true, canvasCard }` immediately so the loading card appears right away while generating in the background (NEVER claim it is already finished, and never retry or poll in a loop — tell the user honestly it is generating on the canvas and link `[title](canvas:<projectId>/<nodeId>)`). Emit `kind` and `title` BEFORE `prompt`.",
    inputSchema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: ["image", "video", "music"],
          description: "Emit FIRST. Whether to generate an 'image', a 'video', or 'music'.",
        },
        title: {
          type: "string",
          description:
            "Emit SECOND (before `prompt`). Concise, human-readable display title for the created canvas card or track (e.g. '夏日海滩主视觉').",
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
          maximum: 180,
          description: "Optional duration in seconds (e.g. 3-15 for videos, 15-180 for music).",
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
          description:
            "Emit AFTER `kind` and `title`. Detailed visual or motion generation prompt.",
        },
      },
      required: ["kind", "prompt"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_list_media_models",
    description:
      "List available image/video/music models and diagnose workspace settings & provider readiness (列出可用生图/视频/音乐模型与工作区默认设置、服务商、CLI就绪状态诊断).",
    inputSchema: {
      type: "object",
      properties: {
        surface: {
          type: "string",
          enum: ["image", "video", "music", "all"],
          description: "Optional filter by media surface (default 'all').",
        },
        include_diagnostics: {
          type: "boolean",
          description: "Include non-secret workspace defaults, CLI readiness, and resource counts (default true).",
        },
      },
      additionalProperties: false,
    },
    readOnly: true,
  },
  {
    name: "loom_edit_canvas",
    description:
      "Edit Loom canvas slides, webpages, storyboards, visual cards, reasoning boards, layout, grouping, edges, and downstream refresh.",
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
          description: "Canvas operation.",
        },
        title: {
          type: "string",
          description: "Card or slide title (emit right after action when creating).",
        },
        card_id: {
          type: "string",
          description: "Target card ID.",
        },
        project_id: {
          type: "string",
          description: "Project ID (default active).",
        },
        file_path: {
          type: "string",
          description: "Fallback linked file path.",
        },
        slide_action: {
          type: "string",
          enum: ["update", "add", "delete", "reorder", "set_aspect_ratio"],
          description: "Slide op (default 'update').",
        },
        slide_index: {
          type: "integer",
          minimum: 1,
          description: "1-based slide index.",
        },
        from_index: {
          type: "integer",
          minimum: 1,
          description: "Source index for reorder.",
        },
        to_index: {
          type: "integer",
          minimum: 1,
          description: "Target index for reorder.",
        },
        order: {
          type: "array",
          items: { type: "integer", minimum: 1 },
          description: "1-based slide order array.",
        },
        body_html: {
          type: "string",
          description: "Slide HTML body.",
        },
        speaker_notes: {
          type: "string",
          description: "Slide speaker notes.",
        },
        find: {
          type: "string",
          description: "HTML snippet to replace.",
        },
        replace: {
          type: "string",
          description: "Replacement HTML.",
        },
        append_body: {
          type: "string",
          description: "HTML appended before </body>.",
        },
        add_note: {
          type: "string",
          description: "Note text for update_reasoning.",
        },
        markdown: {
          type: "string",
          description: "Markdown summary for update_reasoning.",
        },
        nodes: {
          type: "array",
          items: { type: "object" },
          description: "Whiteboard graph nodes.",
        },
        edges: {
          type: "array",
          items: { type: "object" },
          description: "Whiteboard graph edges.",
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
        folder_id: {
          type: "string",
          description: "Folder ID filter (or 'root').",
        },
        space_id: {
          type: "string",
          description: "Shared space ID filter.",
        },
        only_current_agent: {
          type: "boolean",
          description: "When true, restrict search to assets created under this assistant.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 20,
          description: "Max results (1-20, default 5).",
        },
      },
      additionalProperties: false,
    },
    readOnly: true,
  },
  {
    name: "loom_use_library_asset",
    description:
      "Open a Personal Library asset by asset_id, stage its file into this assistant's workspace, and read metadata, OCR text, and reverse-prompt.",
    inputSchema: {
      type: "object",
      properties: {
        asset_id: {
          type: "string",
          minLength: 1,
          maxLength: 128,
          description: "Asset ID from loom_search_library_assets.",
        },
        stage_to_workspace: {
          type: "boolean",
          description: "Copy file into workspace (default true).",
        },
        include_prompt: {
          type: "boolean",
          description: "Include reverse-prompt, tags, style, OCR (default true).",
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
      "Organize, analyze, trace lineage, and manage spaces in the Personal Library (创作资料库管理、文件夹/空间/AI分析打标/血缘追踪): list_folders, create_folder, move_asset, update_asset, delete_asset, analyze_asset, get_lineage, list_spaces, create_space, or delete_space.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "list_folders",
            "create_folder",
            "move_asset",
            "update_asset",
            "delete_asset",
            "analyze_asset",
            "get_lineage",
            "list_spaces",
            "create_space",
            "delete_space",
          ],
          description: "Library management action to perform.",
        },
        asset_id: {
          type: "string",
          description:
            "Target asset or folder ID (required for move_asset/update_asset/delete_asset/analyze_asset; optional filter for get_lineage).",
        },
        name: {
          type: "string",
          description: "Folder/space name for create_folder/create_space, or updated display name for update_asset.",
        },
        parent_id: {
          type: ["string", "null"],
          description:
            "Parent folder ID for create_folder / move_asset. Pass null or empty string to move to root.",
        },
        space_id: {
          type: "string",
          description: "Optional Personal Library space ID (required for delete_space).",
        },
        analysis_kind: {
          type: "string",
          enum: ["metadata", "prompt"],
          description: "Analysis mode for analyze_asset: 'metadata' (tags/style/summary, default) or 'prompt' (reverse prompt).",
        },
        confirm: {
          type: "boolean",
          description: "Set true after explicit user confirmation for destructive delete actions.",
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
      "Manage DESIGN.md systems: list/filter, get, extract, import/patch, rollback/delete, audit, export.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "list",
            "get",
            "extract_url",
            "extract_browser",
            "extract_image",
            "extract_video",
            "import_markdown",
            "patch",
            "rollback",
            "delete",
            "audit",
            "export",
          ],
        },
        asset_id: { type: "string" },
        query: { type: "string" },
        source: { type: "string", enum: ["all", "preset", "custom"] },
        tone: { type: "string", enum: ["all", "light", "dark"] },
        color_hue: {
          type: "string",
          enum: ["neutral", "blue", "purple", "green", "red", "orange", "yellow"],
        },
        domain: {
          type: "string",
          description: "ai|dev-tech|saas|fintech|creative|consumer|health|media",
        },
        style: {
          type: "string",
          description: "minimal|editorial|precision|organic|dark-glow|swiss-grid|glass-3d|vibrant",
        },
        layout: {
          type: "string",
          description: "centered|bento|split|fullbleed|single-col|workspace",
        },
        font_style: { type: "string", enum: ["sans", "geometric", "serif"] },
        limit: { type: "integer", minimum: 1, maximum: 50 },
        url: { type: "string" },
        session_id: { type: "string" },
        file_path: { type: "string", description: "Path or personal-asset:<id>." },
        capture_mode: { type: "string", enum: ["quick", "deep"] },
        name: { type: "string" },
        description: { type: "string" },
        markdown: { type: "string" },
        version_id: { type: "string" },
        format: { type: "string", enum: ["css", "json", "markdown", "all"] },
        output_path: { type: "string" },
        confirm: { type: "boolean" },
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
          enum: [
            "tech-dark",
            "modern-saas",
            "editorial-serif",
            "humanist-warm",
            "swiss-finance",
            "creative-brand",
          ],
          description: "Optional aesthetic mood filter for action='list_fonts'.",
        },
        language: {
          type: "string",
          enum: ["zh-CN", "latin", "mono"],
          description: "Optional language filter for action='list_fonts'.",
        },
        file_path: {
          type: "string",
          description:
            "Workspace relative HTML file path for action='audit_webpage' (e.g. 'outputs/pages/landing.html').",
        },
        capture_screenshots: {
          type: "boolean",
          description:
            "Whether to save full-page desktop/mobile PNG screenshots during audit_webpage (default true).",
        },
        check_mobile: {
          type: "boolean",
          description: "Whether to also audit 390×844 mobile viewport (default true).",
        },
        check_tablet: {
          type: "boolean",
          description: "Whether to also audit 768×1024 tablet viewport (default false).",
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
      "List/inspect Loom workflows, query full workflow capabilities (node types, media models, notification channels, library assets), match user intent to chat workflows, or list official presets (列出工作流/查询工作流完整能力/意图匹配/预设模板): action='list' | 'get' | 'match_intent' | 'list_presets' | 'capabilities'.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list", "get", "match_intent", "list_presets", "capabilities"],
          description:
            "Workflow query mode (auto-inferred from workflow_id/intent if omitted). Use 'capabilities' to inspect all supported node kinds, live image/video models, notification channels, and library assets.",
        },
        workflow_id: {
          type: "string",
          description:
            "Workflow ID to inspect full graph structure (nodes, config, position) and recent runs.",
        },
        intent: {
          type: "string",
          description: "User intent text for action='match_intent' against chat-triggered workflows.",
        },
      },
      additionalProperties: false,
    },
    readOnly: true,
  },
  {
    name: "loom_save_workflow",
    description:
      "Create, replace, incrementally patch (modify/add/remove individual nodes or edges without overwriting unrelated config), duplicate, delete, or convert canvas cards into a runnable Loom workflow DAG (创建/修改/局部微调/复制/删除/画布转工作流).",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["save", "patch", "duplicate", "delete"],
          description:
            "Operation mode: 'save' (default, create or replace), 'patch' (incremental edits via patch_nodes/add_nodes/remove_node_ids/add_edges/remove_edge_ids), 'duplicate' (clone workflow_id), or 'delete' (remove workflow_id).",
        },
        workflow_id: {
          type: "string",
          description: "Existing workflow ID to update/patch/duplicate/delete; omit to create new.",
        },
        from_canvas_project: {
          type: "string",
          description: "Canvas project ID (or 'active') to convert cards/edges into a workflow.",
        },
        node_ids: {
          type: "array",
          items: { type: "string" },
          description: "Optional canvas card IDs subset for from_canvas_project.",
        },
        name: {
          type: "string",
          description: "Workflow name (required when creating without from_canvas_project).",
        },
        description: {
          type: "string",
          description: "Short workflow summary.",
        },
        icon: {
          type: "string",
          description: "Icon key (default 'hub').",
        },
        auto_layout: {
          type: "boolean",
          description: "Auto-layout nodes left-to-right (default true).",
        },
        nodes: {
          type: "array",
          description:
            "Nodes (trigger, asset, llm, approval, condition, artifact, notify, browser, tool, canvas_op, subworkflow, note).",
          items: {
            type: "object",
            properties: {
              id: {
                type: "string",
                description: "Unique node ID.",
              },
              kind: {
                type: "string",
                enum: [
                  "trigger",
                  "asset",
                  "llm",
                  "media",
                  "condition",
                  "approval",
                  "artifact",
                  "notify",
                  "browser",
                  "tool",
                  "canvas_op",
                  "subworkflow",
                  "note",
                ],
                description: "Node kind (prefer 'artifact' over 'media').",
              },
              title: {
                type: "string",
                description: "Node title.",
              },
              subtitle: {
                type: "string",
                description: "Optional subtitle.",
              },
              position: {
                type: "object",
                properties: {
                  x: { type: "number" },
                  y: { type: "number" },
                },
                required: ["x", "y"],
                additionalProperties: false,
              },
              config: {
                type: "object",
                description: "Kind config (see Loom Workflow Creator skill).",
              },
            },
            required: ["id", "kind", "title"],
            additionalProperties: false,
          },
        },
        edges: {
          type: "array",
          description: "Directed edges (set branch/label out of condition nodes).",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              source: { type: "string" },
              target: { type: "string" },
              branch: { type: "string" },
              label: { type: "string" },
            },
            required: ["source", "target"],
            additionalProperties: false,
          },
        },
        patch_nodes: {
          type: "array",
          description:
            "Incremental node updates (requires workflow_id). Merges config keys into existing node config unless replace_config=true.",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Existing node ID to update." },
              kind: {
                type: "string",
                enum: [
                  "trigger",
                  "asset",
                  "llm",
                  "media",
                  "condition",
                  "approval",
                  "artifact",
                  "notify",
                  "browser",
                  "tool",
                  "canvas_op",
                  "subworkflow",
                  "note",
                ],
              },
              title: { type: "string" },
              subtitle: { type: "string" },
              position: {
                type: "object",
                properties: {
                  x: { type: "number" },
                  y: { type: "number" },
                },
                required: ["x", "y"],
                additionalProperties: false,
              },
              config: { type: "object" },
              replace_config: {
                type: "boolean",
                description: "Replace the entire node config instead of shallow-merging.",
              },
            },
            required: ["id"],
            additionalProperties: false,
          },
        },
        add_nodes: {
          type: "array",
          description: "Incremental nodes to append to an existing workflow (requires workflow_id).",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              kind: {
                type: "string",
                enum: [
                  "trigger",
                  "asset",
                  "llm",
                  "media",
                  "condition",
                  "approval",
                  "artifact",
                  "notify",
                  "browser",
                  "tool",
                  "canvas_op",
                  "subworkflow",
                  "note",
                ],
              },
              title: { type: "string" },
              subtitle: { type: "string" },
              position: {
                type: "object",
                properties: {
                  x: { type: "number" },
                  y: { type: "number" },
                },
                required: ["x", "y"],
                additionalProperties: false,
              },
              config: { type: "object" },
            },
            required: ["id", "kind", "title"],
            additionalProperties: false,
          },
        },
        remove_node_ids: {
          type: "array",
          items: { type: "string" },
          description:
            "Incremental node IDs to remove from an existing workflow (auto-removes attached edges).",
        },
        add_edges: {
          type: "array",
          description: "Incremental directed edges to add to an existing workflow.",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              source: { type: "string" },
              target: { type: "string" },
              branch: { type: "string" },
              label: { type: "string" },
            },
            required: ["source", "target"],
            additionalProperties: false,
          },
        },
        remove_edge_ids: {
          type: "array",
          items: { type: "string" },
          description:
            "Incremental edge IDs (or 'source->target' strings) to remove from an existing workflow.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "loom_run_workflow",
    description:
      "Control Loom workflow execution (运行/查状态/审批通过/打回重跑/取消工作流): start, get_status (or status), approve_step, rerun_step, or cancel.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["start", "get_status", "status", "approve_step", "rerun_step", "cancel"],
          description: "Workflow execution control action (default 'start').",
        },
        workflow_id: {
          type: "string",
          description: "Workflow ID to start when action='start'.",
        },
        run_id: {
          type: "string",
          description: "Workflow run ID (required for get_status, approve_step, rerun_step, cancel).",
        },
        node_id: {
          type: "string",
          description: "Target node ID (required for rerun_step; optional for approve_step, defaults to waitingNodeId).",
        },
        cascade: {
          type: "boolean",
          description: "Reset downstream dependent steps when action='rerun_step' (default true).",
        },
        answers: {
          type: "object",
          additionalProperties: { type: "string" },
          description: "Single/text approval answers keyed by question ID for approve_step.",
        },
        multi_answers: {
          type: "object",
          additionalProperties: { type: "array", items: { type: "string" } },
          description: "Multi-select approval answers keyed by question ID for approve_step.",
        },
        skipped: {
          type: "boolean",
          description: "Skip waiting approval step with defaults when action='approve_step'.",
        },
        regenerate: {
          type: "boolean",
          description: "Reject approval and ask upstream nodes to regenerate when action='approve_step'.",
        },
        custom_note: {
          type: "string",
          description: "Optional extra feedback note for approve_step.",
        },
        trigger_input: {
          type: "string",
          description: "Optional trigger brief or input payload for action='start'.",
        },
        project_id: {
          type: "string",
          description: "Optional Loom project ID to deliver workflow outputs onto canvas in-place.",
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
      "Generate HTML webpages, 16:9 HTML presentations, or Markdown documents on the Loom canvas (spawns card immediately and streams in background by default).",
    inputSchema: {
      type: "object",
      properties: {
        format: {
          type: "string",
          enum: ["webpage", "presentation", "document"],
          description: "Output format: webpage, presentation (16:9), or document (Markdown).",
        },
        title: {
          type: "string",
          description: "Concise card title.",
        },
        prompt: {
          type: "string",
          minLength: 1,
          description: "Detailed brief, outline, style direction, or revision notes.",
        },
        slides: {
          type: "integer",
          minimum: 2,
          maximum: 30,
          description: "Slide count for presentation (default 6-8).",
        },
        design_system_id: {
          type: "string",
          description: "DESIGN.md asset ID to lock palette, typography & surface craft.",
        },
        media_tier: {
          type: "string",
          enum: ["auto", "code-only", "image-only", "full-media"],
          description: "Tier override: auto, code-only, image-only, or full-media.",
        },
        images: {
          type: "array",
          maxItems: 3,
          description: "Up to 3 bespoke images to generate in parallel and embed inline.",
          items: {
            type: "object",
            properties: {
              slot: { type: "string", description: "Slot label (e.g. hero, section-1)." },
              prompt: { type: "string", minLength: 1, description: "Image generation prompt." },
              aspect_ratio: { type: "string", description: "Aspect ratio (default 16:9)." },
              role: {
                type: "string",
                enum: ["subject", "atmosphere"],
                description: "'subject' (default) or 'atmosphere' (backdrop behind UI).",
              },
            },
            required: ["prompt"],
            additionalProperties: false,
          },
        },
        videos: {
          type: "array",
          maxItems: 2,
          description: "Up to 2 parallel videos (only when user requests video or full-media).",
          items: {
            type: "object",
            properties: {
              slot: { type: "string", description: "Slot label (e.g. hero, showcase)." },
              prompt: { type: "string", minLength: 1, description: "Cinematography prompt." },
              aspect_ratio: { type: "string", description: "Aspect ratio (default 16:9)." },
              duration: { type: "integer", minimum: 3, maximum: 15, description: "Seconds (default 6)." },
              role: {
                type: "string",
                enum: ["ambient-loop", "scroll-scrub"],
                description: "'ambient-loop' (default) or 'scroll-scrub' (ffmpeg frames).",
              },
            },
            required: ["prompt"],
            additionalProperties: false,
          },
        },
        card_id: { type: "string", description: "Existing card ID to revise in-place." },
        source_path: { type: "string", description: "Existing file path to revise in-place." },
        output_path: { type: "string", description: "Custom workspace output path." },
        project_id: { type: "string", description: "Project ID (default active)." },
        wait: { type: "boolean", description: "Wait synchronously (default false)." },
      },
      required: ["format", "prompt"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_browser",
    description:
      "Built-in Loom canvas browser tool (open, snapshot, act, collect). Use loom_user_chrome for the user's own logged-in Chrome.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["open", "snapshot", "act", "collect"], description: "Operation." },
        url: { type: "string", description: "Target URL or query (open)." },
        node_id: { type: "string", description: "Canvas browser node ID." },
        session_id: { type: "string", description: "Session ID ('collector' or 'node-<id>')." },
        mode: { type: "string", description: "open: desktop|mobile; collect: screenshot|text|images." },
        interactive: { type: "boolean", description: "Interactive @ref elements only (default true)." },
        full_page: { type: "boolean", description: "Full-page screenshot (default false)." },
        project_id: { type: "string", description: "Project ID." },
        place_on_canvas: { type: "boolean", description: "Place/update canvas card (default true)." },
        actions: {
          type: "array",
          description: "Batch interactions ({ action/kind, target?, text?, key?, direction?, amount?, ms? }).",
          items: { type: "object", additionalProperties: true },
        },
        interaction: {
          type: "string",
          enum: ["click", "fill", "type", "press", "scroll", "wait", "back", "forward", "reload"],
          description: "Single interaction shortcut.",
        },
        target: { type: "string", description: "Element @ref or CSS selector." },
        text: { type: "string", description: "Text for fill/type." },
        key: { type: "string", description: "Key for press (e.g. Enter)." },
        direction: { type: "string", enum: ["up", "down", "left", "right"], description: "Scroll dir." },
        amount: { type: "number", description: "Scroll px (default 600)." },
        ms: { type: "number", description: "Wait ms." },
        image_urls: { type: "array", items: { type: "string" }, description: "Image URLs to save." },
        max_images: { type: "integer", minimum: 0, maximum: 12, description: "Max images (0=list)." },
        title: { type: "string", description: "Collected card title." },
        add_to_canvas: { type: "boolean", description: "Place onto canvas (default true)." },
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
          description:
            "Optional existing canvas browser node ID to control. Omit to create a new browser node on the canvas.",
        },
        session_id: {
          type: "string",
          description:
            "Optional explicit browser session ID (e.g. 'collector' for the side collector tab or 'node-<nodeId>').",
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
          description:
            "Optional explicit session ID (defaults to 'collector' if node_id is omitted).",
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
          description:
            "Auto-save up to N top images onto the canvas when mode='images' (0 = list only).",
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
  {
    name: "loom_user_chrome",
    description:
      "Control the user's running Chrome/Chromium via local CDP, reusing logged-in sessions and open tabs.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "status",
            "tabs",
            "switch_tab",
            "close_tab",
            "open",
            "snapshot",
            "act",
            "text",
            "screenshot",
            "eval",
          ],
          description: "Browser op.",
        },
        cdp: { type: "string", description: "CDP port/URL (omit to auto-discover)." },
        url: { type: "string", description: "URL or query (open)." },
        new_tab: { type: "boolean", description: "New tab (default true)." },
        tab_index: { type: "integer", minimum: 0, description: "0-based tab index." },
        interactive: { type: "boolean", description: "Interactive @eN only (default true)." },
        annotate: { type: "boolean", description: "Draw @eN boxes on screenshot." },
        full_page: { type: "boolean", description: "Full-page screenshot." },
        actions: {
          type: "array",
          description: "Batch of up to 20 actions ({ action, target?, text?, key?, direction?, amount?, ms? }).",
          items: { type: "object", additionalProperties: true },
        },
        snapshot_after: { type: "boolean", description: "Return snapshot after act (default true)." },
        expression: { type: "string", description: "JS expression (eval)." },
        save_to_canvas: { type: "boolean", description: "Save screenshot to canvas." },
        title: { type: "string", description: "Canvas card title." },
        project_id: { type: "string", description: "Project ID." },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_export_artifact",
    description:
      "Export Loom workspace files or canvas cards into deliverable formats (导出交付物): convert presentation HTML -> native .pptx, HTML/Markdown -> .pdf or styled .html, and CSV tables -> .csv / .tsv / .json.",
    inputSchema: {
      type: "object",
      properties: {
        format: {
          type: "string",
          enum: ["pptx", "pdf", "html", "csv", "tsv", "json"],
          description: "Target export format.",
        },
        card_id: {
          type: "string",
          description: "Canvas card ID to export from.",
        },
        file_path: {
          type: "string",
          description: "Workspace-relative source file path (when card_id is omitted).",
        },
        output_path: {
          type: "string",
          description: "Optional output path (defaults under outputs/exports/).",
        },
        project_id: {
          type: "string",
          description: "Optional Loom project ID.",
        },
        aspect_ratio: {
          type: "string",
          enum: ["16:9", "4:3", "9:16", "1:1"],
          description: "Presentation aspect ratio for format='pptx'.",
        },
        landscape: {
          type: "boolean",
          description: "Landscape page orientation for format='pdf' (default false).",
        },
      },
      required: ["format"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_edit_clip",
    description:
      "Create, inspect, edit, or export Loom timeline video-clip projects (视频剪辑时间线编辑与成片导出): manage clips, markers, frame rate/canvas settings, and render final video via ffmpeg.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "create",
            "add_clip",
            "update_clip",
            "remove_clip",
            "reorder_clips",
            "add_marker",
            "remove_marker",
            "set_settings",
            "export_video",
          ],
          description: "Clip timeline operation to perform.",
        },
        card_id: {
          type: "string",
          description: "Clip project card ID on canvas.",
        },
        project_id: {
          type: "string",
          description: "Optional Loom project ID.",
        },
        file_path: {
          type: "string",
          description: "Workspace-relative .clip.json path.",
        },
        output_path: {
          type: "string",
          description: "Output video path for action='export_video'.",
        },
        place_on_canvas: {
          type: "boolean",
          description: "Place exported video on canvas (default true).",
        },
        title: {
          type: "string",
          description: "Card or project title.",
        },
        clips: {
          type: "array",
          items: { type: "object" },
          description: "Initial clips array for action='create'.",
        },
        clip_id: {
          type: "string",
          description: "Clip ID for update_clip / remove_clip.",
        },
        clip_ids: {
          type: "array",
          items: { type: "string" },
          description: "Ordered clip IDs for reorder_clips.",
        },
        kind: {
          type: "string",
          enum: ["video", "image", "audio"],
          description: "Media clip kind for add_clip.",
        },
        name: {
          type: "string",
          description: "Clip display label.",
        },
        path: {
          type: "string",
          description: "Workspace media path for add_clip / update_clip.",
        },
        mime_type: {
          type: "string",
          description: "MIME type override.",
        },
        start: { type: "number", description: "Timeline start time in seconds." },
        source_in: { type: "number", description: "Source trim-in seconds." },
        duration: { type: "number", description: "Clip duration in seconds." },
        track: { type: "integer", minimum: 0, description: "Track lane index." },
        volume: { type: "number", description: "Audio volume multiplier (0..2)." },
        muted: { type: "boolean", description: "Mute audio on clip." },
        fit: { type: "string", enum: ["contain", "cover"], description: "Visual fit mode." },
        fade_in: { type: "number", description: "Fade-in duration in seconds." },
        fade_out: { type: "number", description: "Fade-out duration in seconds." },
        playback_rate: { type: "number", description: "Speed multiplier." },
        loop: { type: "boolean", description: "Loop media item." },
        marker_id: { type: "string", description: "Marker ID for remove_marker." },
        time: { type: "number", description: "Marker time in seconds." },
        label: { type: "string", description: "Marker label." },
        width: { type: "integer", description: "Timeline width in pixels." },
        height: { type: "integer", description: "Timeline height in pixels." },
        export_format: {
          type: "string",
          enum: ["mp4", "webm", "mov"],
          description: "Export video container format.",
        },
        playhead: { type: "number", description: "Current playhead position in seconds." },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_card_tools",
    description:
      "Specialized Loom canvas card actions (表格精修/卡片版本历史与主版本切换/分镜资产绑定与批量出图/图片局部重绘替换抠图裁剪旋转调色/设计规范置入画布与连线): patch_table, list_card_history, set_primary_version, bind_storyboard_assets, generate_storyboard_shots, edit_image, and place_design_system.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "patch_table",
            "list_card_history",
            "set_primary_version",
            "bind_storyboard_assets",
            "generate_storyboard_shots",
            "edit_image",
            "place_design_system",
          ],
          description: "Specialized card operation to execute.",
        },
        card_id: { type: "string", description: "Target card/node ID." },
        project_id: { type: "string", description: "Optional Loom project ID." },
        file_path: { type: "string", description: "Optional workspace-relative file path." },
        title: { type: "string", description: "Optional card title override." },
        table_action: {
          type: "string",
          enum: [
            "add_row",
            "update_cell",
            "update_row",
            "delete_row",
            "add_column",
            "delete_column",
            "sort",
          ],
          description: "CSV table operation for action='patch_table'.",
        },
        row_index: { type: "integer", minimum: 1, description: "1-based data row index." },
        column: { type: ["string", "integer"], description: "Column name or 0-based index." },
        value: { type: "string", description: "Cell string value for update_cell." },
        values: {
          type: ["array", "object"],
          description: "Row cell values array or column->value object.",
        },
        column_name: { type: "string", description: "Column header for add_column." },
        default_value: { type: "string", description: "Default cell value for add_column." },
        direction: { type: "string", enum: ["asc", "desc"], description: "Sort order." },
        version_id: { type: "string", description: "Target version ID for set_primary_version." },
        assets: {
          type: "array",
          items: { type: "object" },
          description: "Character/scene/prop assets to bind for action='bind_storyboard_assets'.",
        },
        shot_indices: {
          type: "array",
          items: { type: "integer", minimum: 0 },
          description: "0-based shot indices for generate_storyboard_shots.",
        },
        reference_images: {
          type: "array",
          items: { type: "string" },
          description: "Workspace reference image paths / personal-asset:<id> refs.",
        },
        wait: { type: "boolean", description: "Wait for generation completion (default true)." },
        model_id: { type: "string", description: "Optional media model ID." },
        aspect_ratio: {
          type: "string",
          enum: ["16:9", "9:16", "1:1", "4:3", "3:4"],
          description: "Aspect ratio override.",
        },
        edit_mode: {
          type: "string",
          enum: ["inpaint", "replace", "cutout", "crop", "rotate", "adjust"],
          description: "Image edit mode for action='edit_image'.",
        },
        prompt: { type: "string", description: "Edit prompt for inpaint/replace/cutout." },
        crop_rect: {
          type: "object",
          properties: {
            x: { type: "number" },
            y: { type: "number" },
            width: { type: "number" },
            height: { type: "number" },
          },
          description: "Pixel crop rect for edit_mode='crop'.",
        },
        rotate_deg: { type: "number", description: "Rotation angle in degrees for rotate." },
        brightness: { type: "number", description: "Brightness delta (-1..1) for adjust." },
        contrast: { type: "number", description: "Contrast multiplier (0..3) for adjust." },
        saturation: { type: "number", description: "Saturation multiplier (0..3) for adjust." },
        design_system_id: {
          type: "string",
          description: "Design system ID for action='place_design_system'.",
        },
        target_card_ids: {
          type: "array",
          items: { type: "string" },
          description: "Target card IDs wired from the placed design system card.",
        },
        x: { type: "number", description: "Optional target X coordinate." },
        y: { type: "number", description: "Optional target Y coordinate." },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_media_tasks",
    description:
      "Inspect and track background/completed Loom image, video, and music generation tasks (查询生图/视频/音乐异步任务进度与历史): list recent tasks filtered by surface/status or inspect a single task's progress and error details by task_id.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list", "get"],
          description: "Task query action (default 'list', or 'get' when task_id is supplied).",
        },
        task_id: {
          type: "string",
          description: "Target media task ID for action='get'.",
        },
        surface: {
          type: "string",
          enum: ["all", "image", "video", "music"],
          description: "Filter tasks by media modality (default 'all').",
        },
        status: {
          type: "string",
          enum: ["all", "running", "done", "failed"],
          description: "Filter tasks by lifecycle status (default 'all').",
        },
        include_done: {
          type: "boolean",
          description: "Include completed/failed tasks in list results (default true).",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          description: "Max tasks to return (default 20).",
        },
      },
      additionalProperties: false,
    },
    readOnly: true,
  },
  {
    name: "loom_inspiration",
    description:
      "Browse Loom's Inspiration Center (灵感广场/网页与品牌灵感/设计AI日报) and pin references onto canvas: search gallery/web/brand showcases, inspect facets/prompts, read news & Daily Reports.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "search_gallery",
            "get_gallery_facets",
            "get_gallery_item",
            "add_to_canvas",
            "search_web",
            "get_web_facets",
            "search_brand",
            "read_news",
            "read_ai_digest",
            "list_daily_reports",
            "get_daily_report",
            "generate_daily_report",
            "manage_sources",
          ],
          description: "Action.",
        },
        q: { type: "string", description: "Search keyword." },
        item_id: { type: "string", description: "Gallery item ID." },
        source: { type: "string", description: "Gallery source." },
        source_id: { type: "string", description: "Web/brand/news source ID." },
        model: { type: "string", description: "Generator model filter." },
        tag: { type: "string", description: "Gallery tag filter." },
        purpose: { type: "string", description: "Gallery purpose filter." },
        style: { type: "string", description: "Style filter." },
        aspect: { type: "string", description: "Aspect filter (e.g. 16:9)." },
        category: { type: "string", description: "Category (web/brand/news)." },
        scope: { type: "string", enum: ["full-site", "module", "all"], description: "Web scope." },
        platform: { type: "string", enum: ["all", "web", "mobile"], description: "Platform (web)." },
        web_scope: {
          type: "string",
          enum: ["all", "full-site", "section", "b-end"],
          description: "Web scope bucket.",
        },
        tone: { type: "string", enum: ["all", "light", "dark"], description: "Polarity tone." },
        industry: { type: "string", description: "Industry (web)." },
        carrier: { type: "string", enum: ["live-page", "screenshot", "all"], description: "Carrier." },
        sort: { type: "string", enum: ["latest", "random"], description: "Sort order." },
        seed: { type: "integer", description: "Shuffle seed." },
        cursor: { type: "string", description: "Pagination cursor." },
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Max results." },
        refresh: { type: "boolean", description: "Force refresh." },
        card_kind: { type: "string", enum: ["image", "browser"], description: "Card kind." },
        url: { type: "string", description: "Image URL (add_to_canvas)." },
        fallback_url: { type: "string", description: "Fallback image URL." },
        browser_url: { type: "string", description: "Website URL (card_kind=browser)." },
        title: { type: "string", description: "Card title." },
        prompt: { type: "string", description: "Card prompt/note." },
        project_id: { type: "string", description: "Project ID." },
        kind: { type: "string", enum: ["design", "ai"], description: "Report track." },
        date: { type: "string", description: "Date (YYYY-MM-DD)." },
        version: { type: "string", description: "Report version." },
        job_id: { type: "string", description: "Daily report job ID." },
        force: { type: "boolean", description: "Force regenerate." },
        enabled: { type: "boolean", description: "Auto-gen enabled." },
        sources: { type: "object", additionalProperties: { type: "boolean" }, description: "Source map." },
        disabled: { type: "array", items: { type: "string" }, description: "Disabled source IDs." },
        opted_in: { type: "array", items: { type: "string" }, description: "Opted-in source IDs." },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_bot_skills",
    description:
      "Inspect and assign locally installed skills to an assistant without mixing in uninstalled marketplace skills (查看已安装技能/助手技能分配/启停局部技能): list, assign, or unassign.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list", "assign", "unassign"],
          description: "Bot skill management action.",
        },
        bot_id: {
          type: "string",
          description: "Optional assistant/bot ID in this space (defaults to current assistant).",
        },
        skill_name: {
          type: "string",
          description: "Single local installed skill name for assign/unassign.",
        },
        skill_names: {
          type: "array",
          items: { type: "string" },
          description: "List of local installed skill names for assign/unassign.",
        },
        filter: {
          type: "string",
          enum: ["all", "enabled", "disabled"],
          description: "Optional filter when action='list' (default 'all').",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_skill_marketplace",
    description:
      "Browse, preview, and install official Loom Marketplace skills (官方技能市场搜索/预览/安装技能; strictly isolated from local skills until installed with confirm=true).",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["search", "preview", "install"],
          description: "Marketplace action: search catalog, preview SKILL.md, or install locally.",
        },
        query: {
          type: "string",
          description: "Search keywords (Chinese or English) for action='search'.",
        },
        category: {
          type: "string",
          description: "Optional category ID or Chinese category label filter.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 30,
          description: "Max search results (default 10).",
        },
        slug: {
          type: "string",
          description: "Marketplace skill slug/ID (required for preview and install).",
        },
        custom_name: {
          type: "string",
          description: "Optional custom local name when installing.",
        },
        confirm: {
          type: "boolean",
          description: "Set true after explicit user confirmation when action='install'.",
        },
        assign_to_bot: {
          type: "boolean",
          description: "Ensure the newly installed skill is enabled on the assistant (default true).",
        },
        bot_id: {
          type: "string",
          description: "Optional target bot ID when assign_to_bot is true.",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_import_figma",
    description:
      "Import a local offline Figma archive (.fig, .jam, .deck) into the Loom workspace and canvas (导入 Figma .fig 文件/解析图层树与设计规范Token上画布), generating tree.json, tokens.json, assets/, thumbnail.png, and DESIGN-context.md.",
    inputSchema: {
      type: "object",
      properties: {
        file_path: {
          type: "string",
          minLength: 1,
          description: "Workspace relative path or local filesystem path to a .fig, .jam, or .deck file.",
        },
        filename: {
          type: "string",
          description: "Optional display filename override.",
        },
        notes: {
          type: "string",
          description: "Optional architectural or styling notes to include in DESIGN-context.md.",
        },
        project_id: {
          type: "string",
          description: "Optional Loom canvas project ID (defaults to active project).",
        },
        place_on_canvas: {
          type: "boolean",
          description: "Place imported DESIGN-context document and thumbnail cards onto canvas (default true).",
        },
      },
      required: ["file_path"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_notification",
    description:
      "List configured external notification channels and send or test IM/Webhook deliveries (通知渠道列表/飞书/钉钉/企业微信/Slack/Telegram/Webhook推送与测试; sending requires confirm=true).",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list_channels", "send", "test_channel"],
          description: "Notification channel action.",
        },
        channel_id: {
          type: "string",
          description: "Target channel ID for send or test_channel.",
        },
        channel_ids: {
          type: "array",
          items: { type: "string" },
          description: "Multiple target channel IDs for action='send'.",
        },
        title: {
          type: "string",
          description: "Notification title for action='send'.",
        },
        message: {
          type: "string",
          description: "Notification body (Markdown supported) for action='send'.",
        },
        confirm: {
          type: "boolean",
          description: "Must be true after explicit user confirmation when action='send'.",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_habits",
    description:
      "Inspect, propose, confirm, or reject Creative Habits & toolbox defaults for an assistant (查看创作习惯/视觉与文案偏好规则/默认画幅与导出格式).",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list", "propose", "confirm", "reject", "delete"],
          description: "Creative Habits operation.",
        },
        bot_id: {
          type: "string",
          description: "Optional assistant ID (defaults to current assistant).",
        },
        status: {
          type: "string",
          enum: ["all", "confirmed", "pending"],
          description: "Optional rule/board status filter for action='list'.",
        },
        type: {
          type: "string",
          enum: ["image", "slides", "webpage", "text"],
          description: "Creative habit domain for list/propose/confirm.",
        },
        rule_id: {
          type: "string",
          description: "Existing style rule ID for confirm, reject, or delete.",
        },
        board_id: {
          type: "string",
          description: "Existing visual board ID for confirm, reject, or delete.",
        },
        scene: {
          type: "string",
          description: "Short scenario label (<=40 chars) for propose/confirm.",
        },
        text: {
          type: "string",
          description: "Habit preference rule text (<=240 chars) for propose/confirm.",
        },
        quote: {
          type: "string",
          description: "Optional user quote motivating a proposed habit.",
        },
        image_ratio: {
          type: "string",
          description: "Optional default image aspect ratio (e.g. '16:9', '3:4') when action='confirm'.",
        },
        export_format: {
          type: "string",
          description: "Optional default export format (e.g. 'pdf', 'pptx') when action='confirm'.",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
];
