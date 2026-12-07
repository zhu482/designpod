import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../lib/copy-text", () => ({
  useCopyText: () => [false, vi.fn(async () => true), false, vi.fn(), ""] as const,
}));

import { LoomMcpAccessCard } from "./LoomMcpAccessCard";

describe("LoomMcpAccessCard", () => {
  it("renders HTTP MCP URL, HTTP snippet, and stdio snippet cleanly", () => {
    const html = renderToStaticMarkup(<LoomMcpAccessCard />);
    expect(html).toContain('data-testid="loom-mcp-access"');
    expect(html).toContain("/api/mcp");
    expect(html).toContain("loom-mcp-server");
    expect(html).toContain("4 bot task tools");
  });
});
