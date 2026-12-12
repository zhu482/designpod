import { describe, expect, it } from "vitest";
import { curatedAppSource } from "./curated-app-source.js";

describe("curatedAppSource", () => {
  it("finds MasterGo from URL or Chinese alias and marks it for connect_app", async () => {
    const source = curatedAppSource({
      mcpEndpoints: new Set(),
      mcpSlugs: new Set(),
      cliIds: new Set(),
    });
    const urlResult = await source.search("https://mastergo.com/file/123", 5);
    expect(urlResult.hits[0]).toMatchObject({
      id: "mastergo",
      name: "MasterGo",
      next: "connect_app",
    });

    const aliasResult = await source.search("飞书文档", 5);
    expect(aliasResult.hits[0]).toMatchObject({
      id: "feishu",
      name: "Feishu",
      next: "connect_app",
    });
  });

  it("reports already-connected apps clearly", async () => {
    const source = curatedAppSource({
      mcpEndpoints: new Set(["https://mcp.notion.com/mcp"]),
      mcpSlugs: new Set(["figma"]),
      cliIds: new Set(["feishu", "figma", "google-workspace"]),
    });
    const found = await source.find(["figma", "feishu", "google-drive", "google-stitch"]);
    expect(found.hits.map((hit) => [hit.id, hit.description])).toEqual([
      ["figma", "Connected (design)."],
      ["feishu", "Connected (office)."],
      ["google-drive", "Connected (docs)."],
      ["google-stitch", expect.stringContaining('connect_app with app="google-stitch"')],
    ]);
  });
});
