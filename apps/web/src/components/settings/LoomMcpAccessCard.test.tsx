import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../lib/copy-text", () => ({
  useCopyText: () => [false, vi.fn(async () => true), false, vi.fn(), ""] as const,
}));

import { LoomMcpAccessCard } from "./LoomMcpAccessCard";

describe("LoomMcpAccessCard", () => {
  it("renders one unified MCP endpoint and universal client config without redundant entries", () => {
    const html = renderToStaticMarkup(<LoomMcpAccessCard />);
    expect(html).toContain('data-testid="loom-mcp-access"');
    expect(html).toContain("/api/mcp");
    expect(html).toContain("12 tools · 10 resource families · 5 prompts");
    expect(html).not.toContain("claude mcp add");
    expect(html).not.toContain("loom-mcp-server");
  });
});
