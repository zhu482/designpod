import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { inlineLocalHtmlAssets } from "./inline-html-assets.js";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==",
  "base64",
);

describe("inlineLocalHtmlAssets", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function setupWorkspace() {
    const root = await mkdtemp(path.join(os.tmpdir(), "odb-inline-html-"));
    tempDirs.push(root);
    await mkdir(path.join(root, "outputs", "images"), { recursive: true });
    await mkdir(path.join(root, "outputs", "pages"), { recursive: true });
    await writeFile(path.join(root, "outputs", "images", "hero.png"), TINY_PNG);
    await writeFile(path.join(root, "outputs", "images", "bg.webp"), Buffer.from("WEBP_BYTES"));
    return root;
  }

  it("inlines /api/loom/files/agent/... and relative image paths in HTML attributes and CSS url()", async () => {
    const root = await setupWorkspace();
    const html = [
      `<img src="/api/loom/files/agent/bot-1/outputs/images/hero.png?v=123" alt="hero">`,
      `<img src="../images/hero.png" alt="dup">`,
      `<div style="background-image: url('/api/loom/files/agent/bot-1/outputs/images/bg.webp')"></div>`,
      `<img src="https://example.com/remote.png" alt="remote">`,
      `<img src="data:image/png;base64,AAAA" alt="already-data">`,
      `<img src="/api/loom/files/agent/bot-1/outputs/images/missing.png" alt="missing">`,
    ].join("\n");

    const res = await inlineLocalHtmlAssets(html, {
      htmlRelPath: "outputs/pages/landing.html",
      defaultAgentId: "bot-1",
      resolveFile: async ({ agentId, relPath }) => {
        if (agentId !== "bot-1") return null;
        return path.join(root, relPath);
      },
    });

    expect(res.inlinedCount).toBe(3);
    expect(res.uniqueAssets).toBe(2);
    expect(res.html).toContain(`src="data:image/png;base64,${TINY_PNG.toString("base64")}"`);
    expect(res.html).toContain(
      `url('data:image/webp;base64,${Buffer.from("WEBP_BYTES").toString("base64")}')`,
    );
    expect(res.html).toContain(`src="https://example.com/remote.png"`);
    expect(res.html).toContain(`src="data:image/png;base64,AAAA"`);
    expect(res.html).toContain(`src="/api/loom/files/agent/bot-1/outputs/images/missing.png"`);
  });

  it("blocks parent-directory traversal and unauthorized cross-agent references", async () => {
    const root = await setupWorkspace();
    const html = [
      `<img src="../../../etc/passwd.png">`,
      `<img src="/api/loom/files/agent/other-space-bot/outputs/images/hero.png">`,
    ].join("\n");

    const calls: Array<{ agentId: string; relPath: string }> = [];
    const res = await inlineLocalHtmlAssets(html, {
      htmlRelPath: "outputs/pages/landing.html",
      defaultAgentId: "bot-1",
      resolveFile: async (input) => {
        calls.push(input);
        return input.agentId === "bot-1" ? path.join(root, input.relPath) : null;
      },
    });

    expect(res.inlinedCount).toBe(0);
    expect(res.html).toBe(html);
    expect(calls).toEqual([{ agentId: "other-space-bot", relPath: "outputs/images/hero.png" }]);
  });
});
