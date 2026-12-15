import type { ConnectorTool } from "@designpod/adapter-kit";

export const DESIGNPOD_TOOL_NAMES = [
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
  "loom_whiteboard",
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
 * Gives every DesignPod assistant direct read/write access to its active Loom canvas projects.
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
      "Generate/edit images (incl. cutout), videos (t2v/i2v/firstlast/omni), or music on Loom Canvas (returns pending:true immediately when placing on canvas — never claim finished early). Emit `kind` and `title` BEFORE `prompt`.",
    inputSchema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: ["image", "video", "music"],
          description: "Emit FIRST: 'image', 'video', or 'music'.",
        },
        title: {
          type: "string",
          description: "Emit SECOND (before `prompt`): concise card title.",
        },
        aspect_ratio: {
          type: "string",
          description: "Ratio: '1:1', '16:9', '9:16', '3:4', '4:3', '2:3', '3:2', '21:9'.",
        },
        resolution: {
          type: "string",
          description: "'1K'/'2K'/'4K' (image) or '720p'/'1080p' (video).",
        },
        length: {
          type: "integer",
          minimum: 1,
          maximum: 180,
          description: "Duration in seconds (3-15 video, 15-180 music).",
        },
        operation: {
          type: "string",
          enum: ["generate", "cutout"],
          description: "'cutout' for transparent background.",
        },
        video_mode: {
          type: "string",
          enum: ["t2v", "i2v", "firstlast", "omni"],
          description: "Video mode (pass 2 reference_images for 'firstlast').",
        },
        model_id: {
          type: "string",
          description: "Optional media model ID.",
        },
        reference_images: {
          type: "array",
          items: { type: "string" },
          description:
            "Workspace paths, `personal-asset:<id>`, or `inspiration:gallery|web|brand|dataviz|slides:<id>`.",
        },
        project_id: {
          type: "string",
          description: "Target Loom project ID.",
        },
        place_on_canvas: {
          type: "boolean",
          description:
            "Place card on canvas (default true for standalone image/video/music; set false when generating internal webpage assets meant only to embed/replace inside an HTML page).",
        },
        wait: {
          type: "boolean",
          description: "Wait synchronously (default false on canvas).",
        },
        for_webpage: {
          type: "boolean",
          description: "True for webpage visuals: aligns lighting/film craft to bound DESIGN.md.",
        },
        design_system_id: {
          type: "string",
          description: "Optional DESIGN.md ID for webpage photo style alignment.",
        },
        poster_mode: {
          type: "string",
          enum: ["auto", "direct", "bypass", "layered"],
          description:
            "Poster pipeline mode (kind='image', not for_webpage): 'direct' forces the built-in Poster Director (gallery ref search + 保骨换血 ideation + QA); 'layered' builds a clean text-free plate/cutout; 'bypass' skips rewriting ONLY when the user supplied a verbatim detailed prompt; 'auto' is the default.",
        },
        poster_track: {
          type: "string",
          enum: ["auto", "commercial", "concept"],
          description:
            "Optional poster track hint: 'commercial' (product/KV adapting a gallery reference) or 'concept' (original visual metaphor without reference).",
        },
        edit_mode: {
          type: "string",
          enum: ["refine", "extend"],
          description:
            "Poster follow-up edit mode when passing an anchor poster in reference_images: 'refine' keeps composition for targeted text/color edits; 'extend' adapts the anchor hero to a new aspect ratio.",
        },
        reference_strategy: {
          type: "string",
          enum: ["library_first", "library_only", "inspiration_only", "off"],
          description:
            "Unified reference sourcing strategy (default 'library_first'): check Personal Asset Library first and supplement remaining slots from Public Inspiration; 'library_only' uses only Personal Library; 'inspiration_only' uses only Public Inspiration; 'off' disables automatic reference lookup.",
        },
        prompt: {
          type: "string",
          minLength: 1,
          description:
            "Emit AFTER `kind` and `title`. For short/open poster requests (kind='image', not for_webpage), pass the user's concise subject/copy brief (and poster_mode='direct') instead of pre-expanding into a long generic photography prompt so the built-in Poster Director can retrieve gallery references and compose art direction.",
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
          description:
            "Include non-secret workspace defaults, CLI readiness, and resource counts (default true).",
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
        mermaid: {
          type: "string",
          description:
            "Mermaid flowchart/graph source for update_reasoning (auto-laid out natively without overlaps).",
        },
        direction: {
          type: "string",
          enum: ["TD", "LR"],
          description:
            "Flowchart direction ('TD' top-down or 'LR' left-right) for update_reasoning.",
        },
        nodes: {
          type: "array",
          items: { type: "object" },
          description:
            "Whiteboard flowchart/architecture nodes ({ id, label, kind?, x?, y?, note? }).",
        },
        edges: {
          type: "array",
          items: { type: "object" },
          description: "Whiteboard flowchart/architecture edges ({ from, to, label? }).",
        },
        mindmap: {
          type: "object",
          description:
            "Hierarchical mind map tree for update_reasoning ({ topic, layout?, children?: [{ topic, children? } | string] }).",
        },
        append_to_topic: {
          type: "string",
          description:
            "Existing mind map node topic to attach new child branches onto (update_reasoning).",
        },
        branches: {
          type: "array",
          items: { type: "object" },
          description:
            "Child branches to append onto append_to_topic or a new mind map (update_reasoning).",
        },
        replace_board: {
          type: "boolean",
          description:
            "If true, replaces existing whiteboard elements instead of appending (default false).",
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
      "Search Personal Library (logos, product photos, refs, webpages, decks; returns previews).",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", maxLength: 300, description: "Keywords (ZH/EN)." },
        queries: {
          type: "array",
          maxItems: 5,
          items: { type: "string" },
          description: "2-5 ZH/EN terms.",
        },
        tags: {
          type: "array",
          items: { type: "string", minLength: 1, maxLength: 64 },
          maxItems: 8,
          description: "Filter tags.",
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
          description: "Asset kind filter.",
        },
        folder_id: { type: "string", description: "Folder ID or 'root'." },
        space_id: { type: "string", description: "Space ID." },
        only_current_agent: { type: "boolean", description: "Limit to this assistant." },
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
      "Open a Personal Library asset by asset_id, stage into workspace, and inspect image/OCR/reverse-prompt.",
    inputSchema: {
      type: "object",
      properties: {
        asset_id: { type: "string", minLength: 1, maxLength: 128, description: "Asset ID." },
        stage_to_workspace: { type: "boolean", description: "Copy to workspace (default true)." },
        include_prompt: { type: "boolean", description: "Include prompt/tags/OCR (default true)." },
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
          description:
            "Folder/space name for create_folder/create_space, or updated display name for update_asset.",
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
          description:
            "Analysis mode for analyze_asset: 'metadata' (tags/style/summary, default) or 'prompt' (reverse prompt).",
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
        queries: {
          type: "array",
          maxItems: 5,
          items: { type: "string" },
          description: "2-5 ZH/EN terms.",
        },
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
        font_style: { type: "string", enum: ["sans", "geometric", "serif", "mono"] },
        page_type: { type: "string" },
        hero_medium: { type: "string" },
        surface_craft: { type: "string" },
        density: { type: "string" },
        min_score: { type: "integer", minimum: 1, maximum: 9 },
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
      "Web design toolkit: font pairings (list_fonts), icon families (list_icons), media readiness (check_image_capability), and Chromium visual+screenshot QA (audit_webpage).",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["list_fonts", "list_icons", "check_image_capability", "audit_webpage"],
          description: "Toolkit action.",
        },
        query: { type: "string", description: "Font keyword." },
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
          description: "Font mood.",
        },
        language: {
          type: "string",
          enum: ["zh-CN", "latin", "mono"],
          description: "Font language.",
        },
        file_path: { type: "string", description: "HTML path for audit_webpage." },
        design_system_id: {
          type: "string",
          description:
            "Optional DESIGN.md ID for reference-fidelity checks (auto-inherits bound project DESIGN.md if omitted).",
        },
        project_id: {
          type: "string",
          description: "Optional project ID used to inherit bound DESIGN.md for reference checks.",
        },
        capture_screenshots: { type: "boolean", description: "Capture PNGs (default true)." },
        check_mobile: { type: "boolean", description: "Audit 390px mobile (default true)." },
        check_tablet: { type: "boolean", description: "Audit 768px tablet (default false)." },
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
          description:
            "User intent text for action='match_intent' against chat-triggered workflows.",
        },
      },
      additionalProperties: false,
    },
    readOnly: true,
  },
  {
    name: "loom_save_workflow",
    description:
      "Save, patch (add/edit/remove nodes or edges), duplicate, delete, or convert canvas cards into a Loom workflow DAG.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["save", "patch", "duplicate", "delete"],
          description: "Op: save (default), patch, duplicate, or delete.",
        },
        workflow_id: { type: "string", description: "Target workflow ID." },
        from_canvas_project: { type: "string", description: "Canvas project ID or 'active'." },
        node_ids: { type: "array", items: { type: "string" }, description: "Subset of card IDs." },
        name: { type: "string", description: "Workflow name." },
        description: { type: "string", description: "Summary." },
        icon: { type: "string", description: "Icon key." },
        auto_layout: { type: "boolean", description: "Auto-layout (default true)." },
        nodes: {
          type: "array",
          description: "Workflow nodes.",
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
                properties: { x: { type: "number" }, y: { type: "number" } },
                required: ["x", "y"],
                additionalProperties: false,
              },
              config: { type: "object" },
            },
            required: ["id", "kind", "title"],
            additionalProperties: false,
          },
        },
        edges: {
          type: "array",
          description: "Directed edges.",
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
          description: "Patch existing nodes.",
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
                properties: { x: { type: "number" }, y: { type: "number" } },
                required: ["x", "y"],
                additionalProperties: false,
              },
              config: { type: "object" },
              replace_config: { type: "boolean" },
            },
            required: ["id"],
            additionalProperties: false,
          },
        },
        add_nodes: {
          type: "array",
          description: "Append nodes.",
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
                properties: { x: { type: "number" }, y: { type: "number" } },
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
          description: "Node IDs to remove.",
        },
        add_edges: {
          type: "array",
          description: "Append edges.",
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
          description: "Edge IDs or 'source->target' to remove.",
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
          description:
            "Workflow run ID (required for get_status, approve_step, rerun_step, cancel).",
        },
        node_id: {
          type: "string",
          description:
            "Target node ID (required for rerun_step; optional for approve_step, defaults to waitingNodeId).",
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
          description:
            "Reject approval and ask upstream nodes to regenerate when action='approve_step'.",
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
      "Generate or revise HTML webpages, 16:9 HTML presentations, or Markdown documents on the Loom canvas. Built-in generator ALREADY runs rendered DOM audit, visual screenshot review, and 1-pass auto-polish internally — do NOT call this tool twice for the same card or run a duplicate audit when it returns visualQaCompleted: true. When revising an existing card, emit `card_id` (or `source_path`) BEFORE `prompt`.",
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
        card_id: {
          type: "string",
          description: "Emit BEFORE `prompt` when revising an existing card in-place.",
        },
        source_path: {
          type: "string",
          description: "Emit BEFORE `prompt` when revising an existing workspace file in-place.",
        },
        output_path: {
          type: "string",
          description: "Custom workspace output path.",
        },
        project_id: {
          type: "string",
          description: "Project ID (default active).",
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
          description: "DESIGN.md ID.",
        },
        design_brief: {
          type: ["string", "object"],
          description: "Structured design brief.",
        },
        existing_assets: {
          type: "array",
          description: "Library (`personal-asset:<id>`) or workspace assets to embed.",
          items: {
            type: "object",
            properties: {
              slot: { type: "string", description: "Role (e.g. logo, hero)." },
              asset_ref: { type: "string", minLength: 1, description: "Asset ref or path." },
              usage: { type: "string", description: "Usage note." },
            },
            required: ["asset_ref"],
            additionalProperties: false,
          },
        },
        reference_images: {
          type: "array",
          items: { type: "string" },
          description: "Visual style ref IDs/paths.",
        },
        inspiration_ids: {
          type: "array",
          items: { type: "string" },
          description: "Inspiration refs.",
        },
        reference_strategy: {
          type: "string",
          enum: ["library_first", "library_only", "inspiration_only", "off"],
          description:
            "Unified reference sourcing strategy (default 'library_first'): prioritize Personal Asset Library & custom DESIGN.md first, supplementing with Public Inspiration when needed; 'library_only' restricts to Personal Library/custom DESIGN.md; 'inspiration_only' uses Public Inspiration; 'off' disables auto-reference lookup.",
        },
        media_tier: {
          type: "string",
          enum: ["auto", "code-only", "image-only", "full-media"],
          description: "Media tier.",
        },
        edit_mode: {
          type: "string",
          enum: ["auto", "patch", "rewrite"],
          description: "Edit mode: auto/patch or rewrite.",
        },
        target_selector: {
          type: "string",
          description: "CSS selector for surgical edit.",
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
              duration: {
                type: "integer",
                minimum: 3,
                maximum: 15,
                description: "Seconds (default 6).",
              },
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
        action: {
          type: "string",
          enum: ["open", "snapshot", "act", "collect"],
          description: "Operation.",
        },
        url: { type: "string", description: "Target URL or query (open)." },
        node_id: { type: "string", description: "Canvas browser node ID." },
        session_id: { type: "string", description: "Session ID ('collector' or 'node-<id>')." },
        mode: {
          type: "string",
          description: "open: desktop|mobile; collect: screenshot|text|images.",
        },
        interactive: {
          type: "boolean",
          description: "Interactive @ref elements only (default true).",
        },
        full_page: { type: "boolean", description: "Full-page screenshot (default false)." },
        project_id: { type: "string", description: "Project ID." },
        place_on_canvas: {
          type: "boolean",
          description: "Place/update canvas card (default true).",
        },
        actions: {
          type: "array",
          description:
            "Batch interactions ({ action/kind, target?, text?, key?, direction?, amount?, ms? }).",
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
        direction: {
          type: "string",
          enum: ["up", "down", "left", "right"],
          description: "Scroll dir.",
        },
        amount: { type: "number", description: "Scroll px (default 600)." },
        ms: { type: "number", description: "Wait ms." },
        image_urls: {
          type: "array",
          items: { type: "string" },
          description: "Image URLs to save.",
        },
        max_images: {
          type: "integer",
          minimum: 0,
          maximum: 12,
          description: "Max images (0=list).",
        },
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
          description:
            "Batch of up to 20 actions ({ action, target?, text?, key?, direction?, amount?, ms? }).",
          items: { type: "object", additionalProperties: true },
        },
        snapshot_after: {
          type: "boolean",
          description: "Return snapshot after act (default true).",
        },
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
      "Browse Inspiration Center (gallery/web/dataviz/slides showcases, prompts, news & Daily Reports) and pin refs to canvas.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "get_schema",
            "search_gallery",
            "similar_gallery",
            "get_gallery_facets",
            "get_gallery_item",
            "add_to_canvas",
            "search_web",
            "get_web_facets",
            "search_dataviz",
            "search_slides",
            "read_news",
            "read_ai_digest",
            "list_daily_reports",
            "get_daily_report",
            "generate_daily_report",
            "manage_sources",
          ],
          description: "Action.",
        },
        mode: {
          type: "string",
          enum: ["search", "anchor_set"],
          description:
            "Slides mode: use 'anchor_set' with action='search_slides' to fetch 3 cohesive 8-9pt slides from the same aesthetic (Cover + KPI/Chart + Arch/Bento) to lock Deck DESIGN.md.",
        },
        q: { type: "string", description: "Keyword." },
        queries: {
          type: "array",
          maxItems: 5,
          items: { type: "string" },
          description: "2-5 ZH/EN terms.",
        },
        channel: {
          type: "string",
          enum: ["visual", "web", "slides", "dataviz"],
          description: "Optional inspiration channel for similar_gallery (defaults to visual).",
        },
        item_id: {
          type: "string",
          description: "Gallery item ID (or seed ID for similar_gallery).",
        },
        search_id: {
          type: "string",
          description: "Optional searchId from search_gallery for telemetry linkage.",
        },
        domain: {
          type: "string",
          enum: ["all", "editorial_poster", "object_space", "portrait_char", "illus_graphic"],
          description: "Aesthetic transfer domain hard lock for visual gallery.",
        },
        skeleton: {
          type: "string",
          enum: [
            "all",
            "symmetrical",
            "centered",
            "asymmetrical",
            "grid",
            "framed",
            "fullbleed",
            "collage",
          ],
          description: "Composition skeleton preference for visual gallery.",
        },
        has_text: {
          type: "string",
          enum: ["all", "yes", "no"],
          description: "Typography presence preference for visual gallery.",
        },
        angle: {
          type: "string",
          enum: ["all", "top_down", "low_angle", "eye_level", "flat"],
          description: "Camera angle preference for visual gallery.",
        },
        exclude_words: {
          type: "array",
          maxItems: 10,
          items: { type: "string" },
          description:
            "Concrete object words to exclude so references never copy the target subject.",
        },
        colors: {
          type: "array",
          maxItems: 3,
          items: {
            type: "object",
            properties: {
              hex: { type: "string" },
              pct: { type: "number" },
            },
            required: ["hex"],
          },
          description: "Optional CIELAB target palette swatches and coverage percentages.",
        },
        mix_alpha: {
          type: "number",
          minimum: 0.25,
          maximum: 1.0,
          description: "Seed image weight for similar_gallery image+text remix (default 0.65).",
        },
        source: { type: "string", description: "Gallery source." },
        source_id: { type: "string", description: "Web/news source ID." },
        model: { type: "string", description: "Generator model filter." },
        tag: { type: "string", description: "Gallery tag filter." },
        purpose: { type: "string", description: "Gallery purpose filter." },
        style: { type: "string", description: "Style filter." },
        aspect: { type: "string", description: "Aspect filter (e.g. 16:9)." },
        category: { type: "string", description: "Category (web/news)." },
        scope: { type: "string", enum: ["full-site", "module", "all"], description: "Web scope." },
        platform: {
          type: "string",
          enum: ["all", "web", "mobile"],
          description: "Platform (web).",
        },
        web_scope: {
          type: "string",
          enum: ["all", "full-site", "section", "b-end"],
          description: "Web scope bucket.",
        },
        tone: { type: "string", enum: ["all", "light", "dark"], description: "Polarity tone." },
        industry: { type: "string", description: "Industry (web)." },
        page_type: { type: "string", description: "Page type." },
        hero_medium: { type: "string", description: "Hero medium." },
        surface_craft: { type: "string", description: "Surface craft." },
        layout: { type: "string", description: "Layout." },
        font_style: { type: "string", description: "Font style." },
        density: { type: "string", description: "Density." },
        app_style: {
          type: "string",
          description:
            "App visual style filter: minimalism | liquid-glass | soft-aurora | precision-ui | tactile-skeuo | editorial | playful-pop | neobrutalism.",
        },
        view_type: {
          type: "string",
          description:
            "App morphology filter: dashboard-overview | analytics-dataviz | table-list | kanban-schedule | ai-copilot | editor-canvas | media-stage | settings-form | auth-paywall.",
        },
        min_score: { type: "integer", minimum: 1, maximum: 9, description: "Min score." },
        carrier: {
          type: "string",
          enum: ["live-page", "screenshot", "all"],
          description: "Carrier.",
        },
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
        sources: {
          type: "object",
          additionalProperties: { type: "boolean" },
          description: "Source map.",
        },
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
          description:
            "Ensure the newly installed skill is enabled on the assistant (default true).",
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
          description:
            "Workspace relative path or local filesystem path to a .fig, .jam, or .deck file.",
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
          description:
            "Place imported DESIGN-context document and thumbnail cards onto canvas (default true).",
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
          description:
            "Optional default image aspect ratio (e.g. '16:9', '3:4') when action='confirm'.",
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
  {
    name: "loom_whiteboard",
    description:
      "Dedicated Reasoning Whiteboard studio toolset (思维白板专属工具集): draw auto-laid-out flowcharts & architecture diagrams (via Mermaid or structured nodes/edges/groups with zero text overflow & zero zigzag arrows), build/edit/summarize mind maps, add plain text, sticky notes, shapes, workspace images & arrows, and inspect/update/delete individual elements in place (open whiteboards hot-reload automatically).",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "inspect",
            "draw_diagram",
            "draw_flowchart",
            "draw_mindmap",
            "add_elements",
            "update_element",
            "delete_elements",
            "clear",
          ],
          description:
            "Whiteboard operation to execute. Prefer 'draw_diagram' for studio-grade multi-stage architectures, flows, and trees with supply lanes, multi-row corridor buses, and feedback loops.",
        },
        project_id: {
          type: "string",
          description: "Optional Loom project ID (defaults to active project).",
        },
        card_id: {
          type: "string",
          description: "Target whiteboard card ID on canvas.",
        },
        file_path: {
          type: "string",
          description:
            "Target whiteboard workspace file path (e.g. 'outputs/sketches/<name>.reasoning.json'). Omit both card_id and file_path on draw/add actions to auto-create a new whiteboard card.",
        },
        title: {
          type: "string",
          description: "Optional whiteboard title.",
        },
        replace_board: {
          type: "boolean",
          description:
            "If true, replaces existing whiteboard contents instead of appending (default false).",
        },
        diagram: {
          type: "object",
          description:
            "For action='draw_diagram': unified structured diagram spec ({ type: 'architecture'|'flow'|'tree', direction?: 'LR'|'TD', title?, groups?: [{ id, title, variant?: 'stage'|'supply', row?: number }], nodes?: [{ id, group?, title, subtitle?, kind?: 'default'|'focus'|'decision'|'muted' }], edges?: [{ from, to, label?, style?: 'solid'|'dashed', emphasis?: 'spine'|'normal', role?: 'flow'|'supply'|'loop' }], root?: { title, subtitle?, children: [...] } }). Top-level groups/nodes/edges/root fields are also accepted directly.",
        },
        type: {
          type: "string",
          enum: ["architecture", "flow", "tree"],
          description:
            "For action='draw_diagram': diagram type when passing top-level fields instead of nested `diagram`.",
        },
        root: {
          type: "object",
          description:
            "For action='draw_diagram' with type='tree': recursive tree root ({ title, subtitle?, children: [...] }).",
        },
        mermaid: {
          type: "string",
          description:
            "For action='draw_flowchart': Mermaid flowchart/graph syntax (TD/LR, subgraph, [box], ([terminal]), {decision}, ((circle)), -->, -.->, -->|label|). When 2+ subgraphs exist, automatically laid out as equal-height widescreen horizontal stage columns unless diagram_type overrides.",
        },
        diagram_type: {
          type: "string",
          enum: ["flowchart", "stages", "architecture", "matrix", "timeline"],
          description:
            "For action='draw_flowchart': deterministic studio layout mode — 'stages' (equal-height horizontal stage columns, auto-selected when 2+ groups exist), 'flowchart' (single centered spine + side loop lane), 'architecture' (equal-width layered tiers with uniform module cards), 'matrix' (2x2 equal-grid quadrants), or 'timeline' (horizontal milestone spine).",
        },
        theme: {
          type: "string",
          enum: ["mist", "warm", "slate"],
          description:
            "For action='draw_flowchart': editorial color theme — 'mist' (default Ethereal Mist neutral white + soft accents), 'warm' (warm paper editorial), or 'slate' (cool precision tech).",
        },
        direction: {
          type: "string",
          enum: ["TD", "LR"],
          description:
            "For action='draw_flowchart': flow direction ('TD' top-to-bottom default, or 'LR' left-to-right).",
        },
        nodes: {
          type: "array",
          items: { type: "object" },
          description:
            "For action='draw_flowchart': structured nodes ({ id, label, kind?: 'start'|'end'|'process'|'decision'|'actor'|'note'|'warning'|'highlight', note?, group?, fill?, stroke_color?, stroke_style? }). Omit x/y to let the auto-layout engine align cleanly.",
        },
        edges: {
          type: "array",
          items: { type: "object" },
          description:
            "For action='draw_flowchart': directed edges ({ from, to, label?, shape?: 'straight'|'elbow'|'curve', stroke_style?: 'solid'|'dashed', stroke_color?, bidirectional? }).",
        },
        groups: {
          type: "array",
          items: { type: "object" },
          description:
            "For action='draw_flowchart': optional swimlane/section backdrop boxes ({ id, title, fill?, stroke_color? }) grouping nodes that share `node.group === group.id`.",
        },
        auto_layout: {
          type: "boolean",
          description:
            "For action='draw_flowchart': run topological center-aligned auto-layout (default true). Set false only if you provide exact center coordinates for every node.",
        },
        mindmap: {
          type: "object",
          description:
            "For action='draw_mindmap': hierarchical mind map tree ({ topic, layout?: 'right'|'left'|'standard'|'downward'|'upward', children?: [{ topic, children? } | string] }).",
        },
        append_to_topic: {
          type: "string",
          description:
            "For action='draw_mindmap': existing mind map topic text to append `branches` onto in place.",
        },
        branches: {
          type: "array",
          items: { type: "object" },
          description:
            "For action='draw_mindmap': child branch nodes to append onto `append_to_topic` or a new mind map.",
        },
        update_topic: {
          type: "object",
          properties: {
            target: { type: "string" },
            new_topic: { type: "string" },
          },
          required: ["target", "new_topic"],
          description: "For action='draw_mindmap': rename an existing mind map node topic.",
        },
        delete_topic: {
          type: "string",
          description:
            "For action='draw_mindmap': remove a matching mind map node and its subtree.",
        },
        add_summary: {
          type: "object",
          properties: {
            parent_topic: { type: "string" },
            child_topics: { type: "array", items: { type: "string" } },
            summary_text: { type: "string" },
          },
          required: ["child_topics", "summary_text"],
          description:
            "For action='draw_mindmap': attach a native Plait summary bracket (概要/摘要) spanning matching sibling child topics.",
        },
        layout: {
          type: "string",
          enum: ["right", "left", "standard", "upward", "downward"],
          description: "For action='draw_mindmap': mind map layout direction.",
        },
        elements: {
          type: "array",
          items: { type: "object" },
          description:
            "For action='add_elements': list of items ({ kind: 'text'|'note'|'shape'|'image'|'arrow', text?, title?, note?, shape?, image_path?, image_url?, from_id?, to_id?, label?, arrow_shape?, x?, y?, width?, height?, fill?, stroke_color?, stroke_style?, bold?, align? }).",
        },
        element_id: {
          type: "string",
          description: "Target element ID for action='update_element' (or single delete).",
        },
        element_ids: {
          type: "array",
          items: { type: "string" },
          description: "Element IDs to remove for action='delete_elements'.",
        },
        element_title: {
          type: "string",
          description: "Updated primary title for action='update_element'.",
        },
        text: {
          type: "string",
          description: "Updated text body or arrow label for action='update_element'.",
        },
        note: {
          type: "string",
          description: "Updated secondary note text for action='update_element'.",
        },
        fill: {
          type: "string",
          description: "Updated fill hex color for action='update_element'.",
        },
        stroke_color: {
          type: "string",
          description: "Updated stroke hex color for action='update_element'.",
        },
        stroke_style: {
          type: "string",
          enum: ["solid", "dashed", "dotted"],
          description: "Updated stroke style for action='update_element'.",
        },
        x: { type: "number", description: "Updated X coordinate for action='update_element'." },
        y: { type: "number", description: "Updated Y coordinate for action='update_element'." },
        width: { type: "number", description: "Updated width for action='update_element'." },
        height: { type: "number", description: "Updated height for action='update_element'." },
        markdown: {
          type: "string",
          description: "Optional custom Markdown summary stored for AI context recall.",
        },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "loom_app_cli",
    description:
      "Run an authenticated local app CLI (Feishu lark-cli, DingTalk dws, Google Workspace gws) on the host to read docs, wikis, bitables, Drive files, calendars, or group messages, and send updates after user confirmation.",
    inputSchema: {
      type: "object",
      properties: {
        app: {
          type: "string",
          enum: ["feishu", "dingtalk", "google-workspace"],
          description: "Connected local app CLI ID.",
        },
        args: {
          type: "array",
          items: { type: "string" },
          minItems: 1,
          maxItems: 64,
          description:
            "CLI arguments array passed directly without a shell (e.g. ['docs', '+fetch', '--doc', '<url>', '--doc-format', 'markdown']).",
        },
        confirm_write: {
          type: "boolean",
          description:
            "Set true ONLY after the user explicitly confirmed an outbound message or write action.",
        },
        timeout_ms: {
          type: "integer",
          minimum: 1000,
          maximum: 60000,
          description: "Optional timeout in ms (default 25000).",
        },
      },
      required: ["app", "args"],
      additionalProperties: false,
    },
  },
];
