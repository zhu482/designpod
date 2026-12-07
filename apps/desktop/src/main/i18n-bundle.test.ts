import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { expect, it, vi } from "vitest";
import {
  desktopLocaleCatalogFiles,
  emitDesktopLocaleCatalogs,
} from "../../scripts/locale-catalogs.js";
import type * as I18n from "./i18n.js";

it("loads packaged translations on demand and falls back when a catalog is missing", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "odb-i18n-"));
  try {
    const localeDirectory = path.join(directory, "locales");
    const tags = await emitDesktopLocaleCatalogs(localeDirectory);
    expect((await readdir(localeDirectory)).sort()).toEqual(
      tags.map((tag) => `${tag}.json`).sort(),
    );

    const bundle = path.join(directory, "i18n.mjs");
    await build({
      entryPoints: [path.join(import.meta.dirname, "i18n.ts")],
      outfile: bundle,
      bundle: true,
      platform: "node",
      format: "esm",
      plugins: [desktopLocaleCatalogFiles(tags)],
    });

    const i18n: typeof I18n = await import(/* @vite-ignore */ pathToFileURL(bundle).href);
    const label = "Check for Updates…";
    expect(i18n.startDesktopLocale("zh-Hans", "en")).toBe("zh-CN");
    expect(i18n.t(label)).toBe("检查更新…");

    // Removing the catalog before a fresh load falls back to English.
    await rm(path.join(localeDirectory, "zh-CN.json"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const freshI18n: typeof I18n = await import(
        /* @vite-ignore */ `${pathToFileURL(bundle).href}?missing=1`
      );
      const save = vi.fn<(locale: string) => Promise<void>>(async () => {});
      const reportLocale = freshI18n.createLocaleHandler(save, () => {});
      await reportLocale(null, "zh-CN");
      expect(save).toHaveBeenCalledExactlyOnceWith("zh-CN");
      expect(freshI18n.desktopLocale()).toBe("en");
      expect(freshI18n.desktopDirection()).toBe("ltr");
      expect(freshI18n.t(label)).toBe(label);
    } finally {
      warn.mockRestore();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
