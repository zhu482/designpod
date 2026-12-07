# `@loom/mcp-server`

Stdio Model Context Protocol (MCP) server exposing Open DesignBot (ODB) capabilities to external AI coding agents (Claude Code, Codex, OpenClaw, Cursor):

- **Canvas**: `loom_canvas_list_projects`, `loom_canvas_read`, `loom_canvas_read_file`, `loom_canvas_write_file`, `loom_canvas_upsert_card`
- **Personal Library**: `loom_library_search`, `loom_library_save_asset`
- **Media Engine**: `loom_media_list_models`, `loom_media_list_tasks`
- **Workflows**: `loom_workflow_list`, `loom_workflow_get`, `loom_workflow_match_intent`
- **Design Systems & Inspiration**: `loom_design_system_list`, `loom_design_system_get`, `loom_inspiration_search`

## Example Claude Code / Codex MCP Config

```json
{
  "mcpServers": {
    "loom": {
      "command": "node",
      "args": ["packages/loom-mcp-server/src/cli.ts", "--data-dir", "/path/to/loom-data"]
    }
  }
}
```
