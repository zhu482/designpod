import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  extractFigmaSnapshotDir,
  isFigmaSnapshotHtmlPath,
  isOfficialFigmaSvgHtml,
  resolveUpstreamFigmaContext,
} from "./loom-figma-context.js";

describe("loom-figma-context", () => {
  let workspaceRoot: string;

  beforeEach(() => {
    workspaceRoot = mkdtempSync(join(tmpdir(), "odb-figma-ctx-"));
    const snapDir = join(workspaceRoot, "figma", "Duet-IDE");
    mkdirSync(snapDir, { recursive: true });
    writeFileSync(
      join(snapDir, "DESIGN.md"),
      "# Duet IDE Design System\n\n- Background: `#1E1E1E`\n- Surface: `#252526`\n- Accent: `#0D99FF`\n",
      "utf8",
    );
    writeFileSync(
      join(snapDir, "DESIGN-context.md"),
      "# Figma Import: Duet IDE\n\n3-column dark workspace with sidebar, chat, and diff panel.\n",
      "utf8",
    );
    writeFileSync(
      join(snapDir, "tree.json"),
      JSON.stringify([
        {
          id: "1:1",
          name: "Duet IDE",
          type: "FRAME",
          box: { x: 0, y: 0, w: 1440, h: 900 },
          autoLayout: { mode: "HORIZONTAL", spacing: 0 },
        },
        {
          id: "1:2",
          parentId: "1:1",
          name: "Sidebar",
          type: "FRAME",
          box: { x: 0, y: 0, w: 240, h: 900 },
          autoLayout: { mode: "VERTICAL", spacing: 8 },
        },
        {
          id: "1:3",
          parentId: "1:2",
          name: "Title",
          type: "TEXT",
          characters: "Workspaces",
        },
      ]),
      "utf8",
    );
    writeFileSync(
      join(snapDir, "preview.html"),
      '<!doctype html><html><body data-figma-render="official-rest-svg"><svg></svg></body></html>',
      "utf8",
    );
    // Write a non-trivial fake PNG buffer (> 256 bytes) so thumbnail detection picks it up.
    const pngBytes = Buffer.alloc(512, 0x22);
    pngBytes[0] = 0x89;
    pngBytes[1] = 0x50;
    pngBytes[2] = 0x4e;
    pngBytes[3] = 0x47;
    writeFileSync(join(snapDir, "thumbnail.png"), pngBytes);
  });

  afterEach(() => {
    rmSync(workspaceRoot, { recursive: true, force: true });
  });

  it("identifies Figma snapshot paths and official SVG HTML wrappers", () => {
    expect(isFigmaSnapshotHtmlPath("figma/Duet-IDE/preview.html")).toBe(true);
    expect(isFigmaSnapshotHtmlPath("pages/landing.html")).toBe(false);
    expect(extractFigmaSnapshotDir("figma/Duet-IDE/DESIGN.md")).toBe("figma/Duet-IDE");
    expect(
      isOfficialFigmaSvgHtml('<body data-figma-render="official-rest-svg"><svg/></body>'),
    ).toBe(true);
    expect(isOfficialFigmaSvgHtml("<html><body><h1>Regular</h1></body></html>")).toBe(false);
  });

  it("extracts DESIGN.md, tree outline, and visual thumbnail from a linked upstream Figma card", async () => {
    const canvasState = {
      workbenchBasicNodes: [
        {
          id: "figma-card-1",
          kind: "page",
          title: "Duet IDE",
          projectFilePath: "figma/Duet-IDE/preview.html",
          figmaSource: {
            snapshotDir: "figma/Duet-IDE",
            contextPath: "figma/Duet-IDE/DESIGN-context.md",
            designSystemPath: "figma/Duet-IDE/DESIGN.md",
            fileKey: "AbC123",
            nodeId: "1:1",
          },
        },
        {
          id: "target-web-card",
          kind: "page",
          title: "Settings Page",
        },
      ],
      workbenchEdges: [{ id: "e-1", source: "figma-card-1", target: "target-web-card" }],
    };

    const resolved = await resolveUpstreamFigmaContext({
      workspaceRoot,
      canvasState,
      targetCardId: "target-web-card",
    });

    expect(resolved).not.toBeNull();
    expect(resolved!.sourceIsFigmaSnapshot).toBe(false);
    expect(resolved!.primaryDesignSystem?.name).toBe("Duet IDE (Figma)");
    expect(resolved!.primaryDesignSystem?.markdown).toContain("#1E1E1E");
    expect(resolved!.primaryDesignSystem?.hasCoverReference).toBe(true);
    expect(resolved!.thumbnailPaths).toEqual([
      join(workspaceRoot, "figma", "Duet-IDE", "thumbnail.png"),
    ]);
    expect(resolved!.promptBlock).toContain("Upstream Figma Design Reference: Duet IDE");
    expect(resolved!.promptBlock).toContain('TEXT "Workspaces"');
    expect(resolved!.promptBlock).toContain("[VERTICAL gap=8]");
  });

  it("marks sourceIsFigmaSnapshot when deriving directly from a Figma card's preview.html", async () => {
    const resolved = await resolveUpstreamFigmaContext({
      workspaceRoot,
      canvasState: { workbenchBasicNodes: [], workbenchEdges: [] },
      sourcePath: "figma/Duet-IDE/preview.html",
    });
    expect(resolved).not.toBeNull();
    expect(resolved!.sourceIsFigmaSnapshot).toBe(true);
    expect(resolved!.promptBlock).toContain("NOT hand-written HTML");
    expect(resolved!.primaryDesignSystem?.markdown).toContain("#0D99FF");
  });

  it("ignores paused incoming edges from Figma cards", async () => {
    const resolved = await resolveUpstreamFigmaContext({
      workspaceRoot,
      canvasState: {
        workbenchBasicNodes: [
          {
            id: "figma-card-1",
            kind: "page",
            title: "Duet IDE",
            projectFilePath: "figma/Duet-IDE/preview.html",
          },
        ],
        workbenchEdges: [
          {
            id: "e-paused",
            source: "figma-card-1",
            target: "target-web-card",
            data: { paused: true },
          },
        ],
      },
      targetCardId: "target-web-card",
    });
    expect(resolved).toBeNull();
  });
});
