import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPluginMarketplaceMirror } from "./plugin-marketplace-mirror.js";

function sha1Short(input: string): string {
  return createHash("sha1").update(input).digest("hex").slice(0, 20);
}

describe("createPluginMarketplaceMirror", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeTempDataDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "loom-plugin-mirror-test-"));
    tempDirs.push(dir);
    return dir;
  }

  it("loads mirrored catalog from local snapshot and maps logoFile to icon route", async () => {
    const dataDir = makeTempDataDir();
    const mirrorDir = join(dataDir, "loom-engine", "plugin-marketplace");
    mkdirSync(mirrorDir, { recursive: true });
    const iconFile = `${sha1Short("https://github.com/cursor/plugins#plugins/acme")}.svg`;
    writeFileSync(
      join(mirrorDir, "index.json"),
      JSON.stringify({
        schemaVersion: 1,
        entries: [
          {
            id: "cursor:acme",
            name: "acme",
            displayName: "Acme",
            description: "Design workflow connector",
            keywords: ["design"],
            category: null,
            logo: "https://example.com/raw.svg",
            logoFile: iconFile,
            homepage: "https://acme.example.com",
            domains: ["acme.example.com"],
            registry: "Cursor",
            source:
              "https://github.com/cursor/plugins@1111111111111111111111111111111111111111#plugins/acme",
            installedSource: "https://github.com/cursor/plugins#plugins/acme",
            hasConnector: true,
            skillCount: 1,
          },
        ],
      }),
    );

    const mirror = createPluginMarketplaceMirror({
      dataDir,
      env: { NODE_ENV: "production", DESIGNPOD_GALLERY_MIRROR_URL: "off" },
    });

    const entries = await mirror.loadCatalog();
    expect(entries).toHaveLength(1);
    expect(entries?.[0]?.displayName).toBe("Acme");
    expect(entries?.[0]?.logo).toBe(`/api/loom/marketplace/icon/${iconFile}`);
  });

  it("serves mirrored icons from local directory and rejects invalid filenames", async () => {
    const dataDir = makeTempDataDir();
    const iconsDir = join(dataDir, "loom-engine", "plugin-marketplace", "icons");
    mkdirSync(iconsDir, { recursive: true });
    const iconFile = `${sha1Short("icon-test")}.svg`;
    writeFileSync(join(iconsDir, iconFile), "<svg xmlns='http://www.w3.org/2000/svg'/>");

    const mirror = createPluginMarketplaceMirror({
      dataDir,
      env: { NODE_ENV: "production", DESIGNPOD_GALLERY_MIRROR_URL: "off" },
    });

    const resolved = await mirror.loadIcon(iconFile);
    expect(resolved?.contentType).toBe("image/svg+xml");
    expect(resolved?.body.toString("utf8")).toContain("<svg");

    expect(await mirror.loadIcon("../index.json")).toBeNull();
    expect(await mirror.loadIcon("not-a-hash.svg")).toBeNull();
  });

  it("serves mirrored plugin package files without calling fallback fetcher", async () => {
    const dataDir = makeTempDataDir();
    const pkgsDir = join(dataDir, "loom-engine", "plugin-marketplace", "packages");
    mkdirSync(pkgsDir, { recursive: true });
    const installedSource = "https://github.com/cursor/plugins#plugins/acme";
    const resolvedSha = "2222222222222222222222222222222222222222";
    writeFileSync(
      join(pkgsDir, `${sha1Short(installedSource)}.json`),
      JSON.stringify({
        installedSource,
        source: `https://github.com/cursor/plugins@${resolvedSha}#plugins/acme`,
        resolvedSha,
        files: [
          {
            path: ".cursor-plugin/plugin.json",
            content: JSON.stringify({ name: "acme", description: "Acme" }),
          },
        ],
      }),
    );

    const fallback = vi.fn(async () => ({
      resolvedSha: "3333333333333333333333333333333333333333",
      files: [],
    }));
    const mirror = createPluginMarketplaceMirror({
      dataDir,
      env: { NODE_ENV: "production", DESIGNPOD_GALLERY_MIRROR_URL: "off" },
    });
    const fetcher = mirror.createRepoFetcher(fallback);

    const mirrored = await fetcher({
      gitUrl: "https://github.com/cursor/plugins",
      subdir: "plugins/acme",
      ref: resolvedSha,
    });
    expect(mirrored.resolvedSha).toBe(resolvedSha);
    expect(mirrored.files).toHaveLength(1);
    expect(mirrored.files[0]?.path).toBe("plugins/acme/.cursor-plugin/plugin.json");
    expect(fallback).not.toHaveBeenCalled();

    // Unmirrored custom repo falls through cleanly to fallback fetcher
    const custom = await fetcher({
      gitUrl: "https://github.com/custom-org/custom-plugin",
      subdir: undefined,
      ref: undefined,
    });
    expect(custom.resolvedSha).toBe("3333333333333333333333333333333333333333");
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  it("stays disabled by default under Vitest unless mirror env is explicitly set", async () => {
    const dataDir = makeTempDataDir();
    const mirror = createPluginMarketplaceMirror({ dataDir });
    expect(await mirror.loadCatalog()).toBeNull();
  });
});
