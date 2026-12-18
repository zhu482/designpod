import { describe, expect, it } from "vitest";
import {
  assertSafeBrowserHttpUrl,
  BROWSER_VIEWPORT_PRESETS,
  browserSessionIdForNode,
  buildDesignSnapshotScript,
  buildExtractPageScript,
  formatCompactBrowserUrl,
  normalizeBrowserUrl,
  normalizeBrowserViewportMode,
  sanitizeBrowserSessionId,
  scopedBrowserSessionId,
} from "./browser-protocol.js";

describe("browser-protocol", () => {
  it("normalizes domains, localhost, and keeps local filenames as search queries", () => {
    expect(normalizeBrowserUrl("linear.app/features")).toBe("https://linear.app/features");
    expect(normalizeBrowserUrl("localhost:3000/canvas")).toBe("http://localhost:3000/canvas");
    expect(normalizeBrowserUrl("index.html")).toBe("https://www.google.com/search?q=index.html");
    expect(normalizeBrowserUrl("minimalist landing page")).toBe(
      "https://www.google.com/search?q=minimalist%20landing%20page",
    );
  });

  it("blocks unsafe protocols in assertSafeBrowserHttpUrl", () => {
    expect(assertSafeBrowserHttpUrl("https://example.com/a")).toBe("https://example.com/a");
    expect(() => assertSafeBrowserHttpUrl("javascript:alert(1)", "en")).toThrow(
      /Only http\/https/i,
    );
    expect(() => assertSafeBrowserHttpUrl("file:///etc/passwd", "zh-CN")).toThrow(/仅允许访问/);
  });

  it("scopes browser session IDs idempotently and lowercases node session IDs", () => {
    const spaceId = "Space_Alpha_0123456789";
    const once = scopedBrowserSessionId(spaceId, "Node-CardA");
    const twice = scopedBrowserSessionId(spaceId, once);
    expect(once).toBe("space_alpha_0123-node-carda");
    expect(twice).toBe(once);
    expect(browserSessionIdForNode("Card_Upper_1")).toBe("node-card_upper_1");
    expect(sanitizeBrowserSessionId("  ", "fallback")).toBe("fallback");
  });

  it("formats compact URLs and exposes consistent viewport presets", () => {
    expect(formatCompactBrowserUrl("https://www.dribbble.com/shots?q=ui")).toBe(
      "dribbble.com/shots?q=ui",
    );
    expect(normalizeBrowserViewportMode("tablet")).toBe("tablet");
    expect(normalizeBrowserViewportMode("invalid", "mobile")).toBe("mobile");
    expect(BROWSER_VIEWPORT_PRESETS.mobile).toEqual({ width: 390, height: 844 });
    expect(BROWSER_VIEWPORT_PRESETS.tablet).toEqual({ width: 768, height: 1024 });
    expect(BROWSER_VIEWPORT_PRESETS.desktop).toEqual({ width: 1440, height: 900 });
  });

  it("builds valid extraction and snapshot scripts without innerHTML mutations", () => {
    const extractScript = buildExtractPageScript(false);
    expect(extractScript).toContain("new URL(trimmed, location.href)");
    expect(extractScript).not.toContain("innerHTML");

    const snapScript = buildDesignSnapshotScript({ maxElements: 60 });
    expect(snapScript).toContain("data-dp-ref");
    expect(snapScript).not.toContain("innerHTML");
  });
});
