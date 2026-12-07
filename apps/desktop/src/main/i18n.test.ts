import { readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { deferred } from "@opendesignbot/core/test-async";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createLocaleHandler,
  desktopDirection,
  desktopLocale,
  desktopMessages,
  errorDetail,
  resolveDesktopLocale,
  startDesktopLocale,
  t,
  withDetail,
} from "./i18n.js";
import { CATALOGS } from "./locale-catalogs.js";
import { ZH_CN_MESSAGES } from "./locales/zh-CN.js";
import { readUiLocale, writeUiLocale } from "./setup/setup-store.js";

const srcDir = path.resolve(import.meta.dirname, "..");
/** Product and vendor names the setup page shows as they are. */
const UNTRANSLATED = new Set([
  "Open DesignBot",
  "Open DesignBot Cloud",
  "Docker Desktop",
  "OrbStack",
  "Docker Engine",
  "https://odb.example.com",
]);

/** Literal `t("…")` ids; the formatter keeps every string double-quoted. */
function translationIds(source: string): string[] {
  return [...source.matchAll(/\bt\(\s*("(?:\\.|[^"\\])*")/g)].map(
    (match) => JSON.parse(match[1] ?? '""') as string,
  );
}

/** What setup.js translates in setup.html: its text and its title, aria-label and placeholder attributes. */
function setupPageStrings(): string[] {
  const html = readFileSync(path.join(srcDir, "setup-renderer/setup.html"), "utf8");
  const text = [...html.matchAll(/>([^<>]*)</g)].map((match) => match[1]?.trim() ?? "");
  const attributes = [...html.matchAll(/\s(?:title|aria-label|placeholder)="([^"]*)"/g)].map(
    (match) => match[1] ?? "",
  );
  return [...text, ...attributes].filter((value) => value !== "" && !UNTRANSLATED.has(value));
}

function placeholders(message: string): string[] {
  return [...message.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((match) => match[1] ?? "").sort();
}

/** The handler never reads its caller: `handleIpc` has already checked who is calling. */
const event = null;

afterEach(() => {
  startDesktopLocale(null, "en-US");
});

describe("desktop language", () => {
  it.each([
    ["zh-CN", "en-US", "zh-CN"],
    ["zh-Hans", "en-US", "zh-CN"],
    ["en", "zh-CN", "en"],
    [null, "zh-CN", "zh-CN"],
    [null, "zh_CN", "zh-CN"],
    // The app only bundles English and Simplified Chinese; unsupported tags fall back to English.
    ["es", "en-US", "en"],
    ["it", "zh-CN", "en"],
    [null, "ja-JP", "en"],
    [null, undefined, "en"],
  ] as const)("resolves reported %s on a %s system to %s", (reported, system, expected) => {
    expect(resolveDesktopLocale(reported, system)).toBe(expected);
  });

  it("starts in the saved language, ignoring a saved value that is not a language tag", () => {
    expect(startDesktopLocale("zh-Hans", "en-US")).toBe("zh-CN");
    expect(desktopDirection()).toBe("ltr");
    expect(t("Check for Updates…")).toBe("检查更新…");
    expect(t("Open DesignBot {version} is ready to install.", { version: "1.2.0" })).toBe(
      "Open DesignBot 1.2.0 已可安装。",
    );
    expect(desktopMessages()).toBe(ZH_CN_MESSAGES);

    expect(startDesktopLocale("zh-CN; rm -rf /", "en-US")).toBe("en");
    expect(t("Check for Updates…")).toBe("Check for Updates…");
    expect(desktopMessages()).toEqual({});
  });

  it("saves a language the app window reports and rebuilds the menus when it changes", async () => {
    startDesktopLocale(null, "en-US");
    const save = vi.fn(async () => undefined);
    const onChange = vi.fn();
    const handle = createLocaleHandler(save, onChange);

    await handle(event, "zh-CN");
    expect(desktopLocale()).toBe("zh-CN");
    expect(save).toHaveBeenLastCalledWith("zh-CN");
    expect(onChange).toHaveBeenCalledTimes(1);

    // Another Simplified Chinese tag resolves to zh-CN: saved for next launch, menus unchanged.
    await handle(event, "zh-Hans");
    expect(save).toHaveBeenLastCalledWith("zh-Hans");
    expect(onChange).toHaveBeenCalledTimes(1);

    // Every launch reports again; an unchanged language writes nothing.
    await handle(event, "zh-Hans");
    expect(save).toHaveBeenCalledTimes(2);

    await handle(event, "es");
    expect(desktopLocale()).toBe("en");
    expect(save).toHaveBeenLastCalledWith("es");
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("refuses reports that are not language tags", async () => {
    startDesktopLocale(null, "en-US");
    const save = vi.fn(async () => undefined);
    const onChange = vi.fn();
    const handle = createLocaleHandler(save, onChange);

    for (const value of [3, null, {}, "", "e", "es-", "../es", "es\nde", "x".repeat(36), "es;de"])
      await handle(event, value);

    expect(save).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    expect(desktopLocale()).toBe("en");
  });

  it("keeps error messages English for reports and shows their translated detail", () => {
    startDesktopLocale("zh-CN", undefined);
    const error = withDetail(new Error("Page failed to load."), t("Page failed to load."));
    expect(error.message).toBe("Page failed to load.");
    expect(errorDetail(error)).toBe(ZH_CN_MESSAGES["Page failed to load."]);
    expect(errorDetail(new Error("plain"))).toBeUndefined();
    expect(errorDetail(null)).toBeUndefined();
  });

  it("keeps the last report when an earlier save finishes later", async () => {
    startDesktopLocale(null, "en-US");
    const saved: string[] = [];
    const firstWrite = deferred();
    const save = vi.fn(async (locale: string) => {
      if (locale === "zh-CN") await firstWrite.promise;
      saved.push(locale);
    });
    const handle = createLocaleHandler(save, () => undefined);

    const first = handle(event, "zh-CN");
    await vi.waitFor(() => expect(save).toHaveBeenCalledWith("zh-CN"));
    const second = handle(event, "en");
    firstWrite.resolve();
    await Promise.all([first, second]);

    expect(saved).toEqual(["zh-CN", "en"]);
    expect(desktopLocale()).toBe("en");
  });

  it("saves the same language again after a failed save", async () => {
    startDesktopLocale(null, "en-US");
    const save = vi
      .fn(async (_locale: string) => undefined)
      .mockRejectedValueOnce(new Error("disk full"));
    const handle = createLocaleHandler(save, () => undefined);

    await handle(event, "zh-CN");
    await handle(event, "zh-CN");

    expect(save).toHaveBeenCalledTimes(2);
  });

  it("skips writing a report a later one already replaced", async () => {
    startDesktopLocale(null, "en-US");
    const save = vi.fn(async (_locale: string) => undefined);
    const handle = createLocaleHandler(save, () => undefined);

    await Promise.all(["zh-CN", "en", "zh-CN", "en"].map((locale) => handle(event, locale)));

    expect(save).not.toHaveBeenCalledWith("zh-CN");
    expect(save).toHaveBeenLastCalledWith("en");
  });

  it.each(["zh-CN", "zh-Hans"])(
    "opens the next launch in the reported language %s",
    async (locale) => {
      const userData = await mkdtemp(path.join(tmpdir(), "odb-locale-"));
      try {
        await expect(readUiLocale(userData)).resolves.toBeNull();
        const handle = createLocaleHandler(
          (value) => writeUiLocale(userData, value),
          () => undefined,
        );
        startDesktopLocale(await readUiLocale(userData), "en-US");
        await handle(event, locale);

        startDesktopLocale(null, "en-US");
        expect(startDesktopLocale(await readUiLocale(userData), "en-US")).toBe("zh-CN");
      } finally {
        await rm(userData, { recursive: true, force: true });
      }
    },
  );
});

describe.each(Object.entries(CATALOGS))(
  "%s catalog",
  (_locale, catalog: Readonly<Record<string, string>>) => {
    it("keeps every placeholder and leaves no entry empty", () => {
      const empty = Object.entries(catalog).filter(([, value]) => !value.trim());
      const mismatched = Object.entries(catalog).filter(
        ([id, value]) => JSON.stringify(placeholders(id)) !== JSON.stringify(placeholders(value)),
      );
      expect(empty).toEqual([]);
      expect(mismatched).toEqual([]);
    });

    it("translates every desktop t() id and setup page string, and nothing else", () => {
      const ids = new Set(setupPageStrings());
      for (const file of readdirSync(srcDir, { recursive: true, encoding: "utf8" })) {
        if (!/\.(ts|js|cjs)$/.test(file) || file.endsWith(".test.ts")) continue;
        if (file.includes("locales")) continue;
        for (const id of translationIds(readFileSync(path.join(srcDir, file), "utf8"))) ids.add(id);
      }
      const missing = [...ids].filter((id) => !catalog[id]?.trim()).sort();
      const unused = Object.keys(catalog)
        .filter((id) => !ids.has(id))
        .sort();
      expect(missing).toEqual([]);
      expect(unused).toEqual([]);
    });
  },
);
