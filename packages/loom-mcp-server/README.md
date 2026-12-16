# `@designpod/mcp-server`

Stdio Model Context Protocol (MCP) server exposing DesignPod capabilities to external AI coding agents (Claude Code, Codex, OpenClaw, Cursor):

- **Current Project Canvas**: `loom_canvas_query` (`overview` / `get_card` / `read_file`, active project only), `loom_canvas` (`write_file` / `upsert_card`)
- **Personal Asset Library & Custom DESIGN.md**: `loom_library` (`overview`, `search`, `use`, `save`, `get_design_system`)
- **Public Inspiration & Official DESIGN.md**: `loom_inspiration` (`get_schema`, `search_gallery`, `search_web`, `search_dataviz`, `search_slides`, `search_design_systems`, `get_design_system`, `adopt_design_system`, `read_news`, `read_ai_digest`, `list_daily_reports`, `get_daily_report`)
- **Media Engine**: `loom_media` (`list_models` / `list_tasks`)
- **Workflows**: `loom_workflow` (`list` / `get` / `match_intent`)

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
