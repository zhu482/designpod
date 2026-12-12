import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeFigmaNodeId, parseFigmaShareUrl } from "@designpod/canvas-contracts/figma-clipboard";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { importFigmaFromUrl } from "./figma-import.js";
import type { FigmaFetch, RestNode } from "./figma-rest-import.js";
import {
  buildOfficialSvgPreviewHtml,
  convertRestNodeTree,
  FigmaRestError,
  fetchOfficialFigmaSnapshot,
  maskFigmaToken,
  verifyFigmaPersonalAccessToken,
} from "./figma-rest-import.js";

const TOKEN = "figd_test_token_abcdefghijklmnop1234";
const SVG =
  '<?xml version="1.0"?><svg width="320" height="200" viewBox="0 0 320 200" xmlns="http://www.w3.org/2000/svg"><rect id="1:2" width="320" height="200" fill="#111"/><image href="https://cdn.example/img.png" width="10" height="10"/></svg>';

const DOC: RestNode = {
  id: "1:2",
  name: "Hero Card",
  type: "FRAME",
  absoluteBoundingBox: { x: 100, y: 50, width: 320, height: 200 },
  fills: [{ type: "SOLID", color: { r: 0.0667, g: 0.0667, b: 0.0667, a: 1 } }],
  cornerRadius: 16,
  layoutMode: "VERTICAL",
  itemSpacing: 12,
  paddingTop: 24,
  effects: [
    {
      type: "DROP_SHADOW",
      color: { r: 0, g: 0, b: 0, a: 0.2 },
      offset: { x: 0, y: 4 },
      radius: 12,
    },
  ],
  children: [
    {
      id: "1:3",
      name: "Title",
      type: "TEXT",
      characters: "Hello\nFigma",
      absoluteBoundingBox: { x: 124, y: 74, width: 200, height: 40 },
      style: { fontFamily: "Inter", fontWeight: 600, fontSize: 20, lineHeightPx: 24 },
      fills: [{ type: "SOLID", color: { r: 1, g: 1, b: 1, a: 1 } }],
    },
    { id: "1:4", name: "Hidden", type: "RECTANGLE", visible: false },
  ],
};

interface FakeFigma {
  fetch: FigmaFetch;
  calls: string[];
  lastModified: string;
}

function fakeFigma(overrides: { meStatus?: number; imagesStatus?: number } = {}): FakeFigma {
  const state: FakeFigma = {
    calls: [],
    lastModified: "2026-12-11T00:00:00Z",
    fetch: async () => new Response(),
  };
  state.fetch = async (input: string) => {
    state.calls.push(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    if (input.endsWith("/v1/me")) {
      return overrides.meStatus
        ? new Response("Invalid token", { status: overrides.meStatus })
        : json({ id: "42", handle: "zzh", email: "zzh@example.com" });
    }
    if (input.includes("/nodes?ids=")) {
      return json({
        name: "Design File",
        lastModified: state.lastModified,
        nodes: { "1:2": { document: DOC } },
      });
    }
    if (input.includes("?depth=2")) {
      return json({
        name: "Design File",
        document: {
          children: [
            { type: "CANVAS", children: [{ id: "1:2", type: "FRAME", name: "Hero Card" }] },
          ],
        },
      });
    }
    if (input.includes("/v1/images/")) {
      if (overrides.imagesStatus)
        return new Response("Rate limited", { status: overrides.imagesStatus });
      return json({ err: null, images: { "1:2": "https://s3.example/render.svg" } });
    }
    if (input === "https://s3.example/render.svg") return new Response(SVG, { status: 200 });
    if (input === "https://cdn.example/img.png") {
      return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
        status: 200,
        headers: { "content-type": "image/png" },
      });
    }
    return new Response("not found", { status: 404 });
  };
  return state;
}

describe("Figma node id + share URL parsing", () => {
  it("normalizes clipboard, URL and encoded node ids", () => {
    expect(normalizeFigmaNodeId("3463:17150|4|0|0")).toBe("3463:17150");
    expect(normalizeFigmaNodeId("3463-17150")).toBe("3463:17150");
    expect(normalizeFigmaNodeId("3463%3A17150")).toBe("3463:17150");
    expect(normalizeFigmaNodeId("garbage")).toBeUndefined();
    expect(
      parseFigmaShareUrl("https://www.figma.com/design/AbC123/Title?node-id=12-34&t=x")?.nodeId,
    ).toBe("12:34");
  });
});

describe("verifyFigmaPersonalAccessToken", () => {
  it("returns the account label on success and rejects bad tokens", async () => {
    const ok = await verifyFigmaPersonalAccessToken(TOKEN, fakeFigma().fetch);
    expect(ok).toEqual(
      expect.objectContaining({ ok: true, handle: "zzh", accountLabel: "zzh (zzh@example.com)" }),
    );
    const bad = await verifyFigmaPersonalAccessToken(TOKEN, fakeFigma({ meStatus: 403 }).fetch);
    expect(bad.ok).toBe(false);
    const malformed = await verifyFigmaPersonalAccessToken("short", fakeFigma().fetch);
    expect(malformed).toEqual(expect.objectContaining({ ok: false, status: 400 }));
    expect(maskFigmaToken(TOKEN)).toBe("figd_••••1234");
  });
});

describe("convertRestNodeTree", () => {
  it("maps the official REST subtree into decoded nodes relative to the root", () => {
    const nodes = convertRestNodeTree(DOC);
    expect(nodes).toHaveLength(2);
    expect(nodes[0]).toEqual(
      expect.objectContaining({
        id: "1:2",
        box: { x: 0, y: 0, w: 320, h: 200 },
        cornerRadius: 16,
        autoLayout: expect.objectContaining({ mode: "VERTICAL", spacing: 12, paddingTop: 24 }),
        childrenIds: ["1:3"],
      }),
    );
    expect(nodes[0]?.shadows?.[0]).toEqual(expect.objectContaining({ offsetY: 4, radius: 12 }));
    expect(nodes[1]).toEqual(
      expect.objectContaining({
        parentId: "1:2",
        characters: "Hello\nFigma",
        fontName: { family: "Inter", style: "SemiBold" },
        box: { x: 24, y: 24, w: 200, h: 40 },
      }),
    );
  });
});

describe("fetchOfficialFigmaSnapshot", () => {
  let cacheDir: string;
  beforeEach(() => {
    cacheDir = mkdtempSync(join(tmpdir(), "odb-figma-rest-"));
  });
  afterEach(() => rmSync(cacheDir, { recursive: true, force: true }));

  it("renders, inlines remote images, and reuses the cache until the file changes", async () => {
    const figma = fakeFigma();
    const first = await fetchOfficialFigmaSnapshot({
      token: TOKEN,
      fileKey: "AbC123",
      nodeId: "1:2",
      cacheDir,
      fetchImpl: figma.fetch,
    });
    expect(first.fromCache).toBe(false);
    expect(first.width).toBe(320);
    expect(first.svg).toContain("data:image/png;base64,");
    expect(first.svg).not.toContain("https://cdn.example");
    expect(first.decoded.nodeCount).toBe(2);
    const imageCalls = () => figma.calls.filter((c) => c.includes("/v1/images/")).length;
    expect(imageCalls()).toBe(1);

    const second = await fetchOfficialFigmaSnapshot({
      token: TOKEN,
      fileKey: "AbC123",
      nodeId: "1:2",
      cacheDir,
      fetchImpl: figma.fetch,
    });
    expect(second.fromCache).toBe(true);
    expect(imageCalls()).toBe(1);

    figma.lastModified = "2026-12-12T00:00:00Z";
    const third = await fetchOfficialFigmaSnapshot({
      token: TOKEN,
      fileKey: "AbC123",
      nodeId: "1:2",
      cacheDir,
      fetchImpl: figma.fetch,
    });
    expect(third.fromCache).toBe(false);
    expect(imageCalls()).toBe(2);

    const forced = await fetchOfficialFigmaSnapshot({
      token: TOKEN,
      fileKey: "AbC123",
      nodeId: "1:2",
      cacheDir,
      bypassCache: true,
      fetchImpl: figma.fetch,
    });
    expect(forced.fromCache).toBe(false);
    expect(imageCalls()).toBe(3);
  });

  it("resolves the first top-level frame when the link has no node id", async () => {
    const figma = fakeFigma();
    const snap = await fetchOfficialFigmaSnapshot({
      token: TOKEN,
      fileKey: "AbC123",
      fetchImpl: figma.fetch,
    });
    expect(snap.nodeId).toBe("1:2");
    expect(figma.calls.some((c) => c.includes("?depth=2"))).toBe(true);
  });

  it("raises a typed rate-limit error", async () => {
    await expect(
      fetchOfficialFigmaSnapshot({
        token: TOKEN,
        fileKey: "AbC123",
        nodeId: "1:2",
        fetchImpl: fakeFigma({ imagesStatus: 429 }).fetch,
      }),
    ).rejects.toSatisfy((e: unknown) => e instanceof FigmaRestError && e.code === "rate_limited");
  });

  it("preserves Figma's real API error detail on 403/404 responses", async () => {
    const forbiddenFetch: FigmaFetch = async () =>
      new Response(
        JSON.stringify({ status: 403, err: "File type not supported by this endpoint" }),
        {
          status: 403,
        },
      );
    await expect(
      fetchOfficialFigmaSnapshot({
        token: TOKEN,
        fileKey: "SitesKey1",
        nodeId: "0:4",
        fetchImpl: forbiddenFetch,
      }),
    ).rejects.toSatisfy(
      (e: unknown) =>
        e instanceof FigmaRestError &&
        e.code === "forbidden" &&
        e.message.includes("File type not supported by this endpoint"),
    );
  });
});

describe("importFigmaFromUrl", () => {
  let workspaceRoot: string;
  beforeEach(() => {
    workspaceRoot = mkdtempSync(join(tmpdir(), "odb-figma-url-"));
  });
  afterEach(() => rmSync(workspaceRoot, { recursive: true, force: true }));

  it("writes an official snapshot backed by Figma's own SVG", async () => {
    const result = await importFigmaFromUrl({
      workspaceRoot,
      fileKey: "AbC123",
      nodeId: "1:2",
      figmaToken: TOKEN,
      fetchImpl: fakeFigma().fetch,
    });
    expect(result.renderMode).toBe("official-rest-svg");
    expect(result.source).toBe("figma-url");
    expect(result.label).toBe("Hero Card");
    expect(result.designSystemPath).toBe(`${result.snapshotDir}/DESIGN.md`);
    expect(result.figmaFileKey).toBe("AbC123");
    expect(result.figmaNodeId).toBe("1:2");
    expect(result.figmaLastModified).toBe("2026-12-11T00:00:00Z");
    expect(result.figmaUrl).toContain("AbC123");
    expect(result.frameSize).toEqual({ width: 320, height: 200 });
    const dir = join(workspaceRoot, result.snapshotDir);
    expect(existsSync(join(dir, "official.svg"))).toBe(true);
    const html = readFileSync(join(workspaceRoot, result.previewHtmlPath!), "utf8");
    expect(html).toContain('data-figma-render="official-rest-svg"');
    expect(html).toContain("width:320px;height:200px");
    expect(html).not.toContain("<?xml");
    expect(result.designSystemMarkdown).toContain("Inter / SemiBold / 20px");
  });
});

describe("buildOfficialSvgPreviewHtml", () => {
  it("escapes the title and pins the frame size", () => {
    const html = buildOfficialSvgPreviewHtml({ label: "<x>", svg: SVG, width: 320.4, height: 200 });
    expect(html).not.toContain("<title><x>");
    expect(html).toContain("width:320px;height:200px");
  });
});
