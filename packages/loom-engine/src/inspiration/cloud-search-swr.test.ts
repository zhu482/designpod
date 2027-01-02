import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CloudAestheticSearchClient,
  clearCachedCloudSearchSessions,
  configureCloudSearchSwrDiskCache,
} from "./cloud-search-client.js";

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("CloudAestheticSearchClient persistent SWR & default warm-up", () => {
  const prevUrl = process.env.DESIGNPOD_SEARCH_API_URL;
  const prevToken = process.env.DESIGNPOD_SEARCH_API_TOKEN;
  const prevVisual = process.env.DESIGNPOD_VISUAL_GALLERY_ENABLED;
  let tempDir: string | null = null;

  afterEach(() => {
    vi.useRealTimers();
    configureCloudSearchSwrDiskCache(null);
    clearCachedCloudSearchSessions();
    if (prevUrl === undefined) delete process.env.DESIGNPOD_SEARCH_API_URL;
    else process.env.DESIGNPOD_SEARCH_API_URL = prevUrl;
    if (prevToken === undefined) delete process.env.DESIGNPOD_SEARCH_API_TOKEN;
    else process.env.DESIGNPOD_SEARCH_API_TOKEN = prevToken;
    if (prevVisual === undefined) delete process.env.DESIGNPOD_VISUAL_GALLERY_ENABLED;
    else process.env.DESIGNPOD_VISUAL_GALLERY_ENABLED = prevVisual;
    if (tempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  it("persists warmed channel defaults to disk and serves cold-start UI queries with zero network calls", async () => {
    vi.useFakeTimers();
    process.env.DESIGNPOD_SEARCH_API_URL = "https://search.example.test";
    process.env.DESIGNPOD_SEARCH_API_TOKEN = "test-token";
    process.env.DESIGNPOD_VISUAL_GALLERY_ENABLED = "1";

    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-cloud-swr-"));
    const cacheFile = path.join(tempDir, "cloud-swr-v1.json");
    configureCloudSearchSwrDiskCache(cacheFile);

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/v1/schema")) {
        return jsonResponse({ version: "1", channels: [] });
      }
      if (url.endsWith("/v1/facets?channel=visual")) {
        return jsonResponse({ purposes: [{ value: "poster", count: 10 }] });
      }
      if (url.endsWith("/v1/design-systems/search")) {
        return jsonResponse({
          items: [{ id: "ds-1", name: "Studio", isPreset: true, tags: [] }],
          total: 1,
          browsableTotal: 1,
          catalogTotal: 1,
          offset: 0,
          limit: 36,
          hasMore: false,
        });
      }
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      return jsonResponse({
        items: [{ id: `${String(body.channel ?? "item")}-1`, title: "Sample" }],
        total: 1,
        hasMore: false,
        refreshing: false,
      });
    });

    const client = new CloudAestheticSearchClient(fetchMock as unknown as typeof fetch, {
      swrCache: true,
    });

    await client.warmCatalogDefaults();
    const warmedCallCount = fetchMock.mock.calls.length;
    expect(warmedCallCount).toBeGreaterThanOrEqual(8);

    // Flush the debounced disk cache write
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fs.existsSync(cacheFile)).toBe(true);

    // Simulate full process restart: wipe in-memory cache and re-configure the same disk file
    clearCachedCloudSearchSessions();
    configureCloudSearchSwrDiskCache(cacheFile);
    fetchMock.mockClear();

    const freshClient = new CloudAestheticSearchClient(fetchMock as unknown as typeof fetch, {
      swrCache: true,
    });

    const [slides, dataviz, webSection, webBEnd, ds, visual] = await Promise.all([
      freshClient.searchChannel("slides", { sort: "score", offset: 0, limit: 36 }),
      freshClient.searchChannel("dataviz", { sort: "score", offset: 0, limit: 36 }),
      freshClient.searchChannel("web", {
        platform: "web",
        webScope: "section",
        sort: "score",
        offset: 0,
        limit: 36,
      }),
      freshClient.searchChannel("web", {
        platform: "web",
        webScope: "b-end",
        sort: "score",
        offset: 0,
        limit: 36,
      }),
      freshClient.searchDesignSystems({
        granularity: "site",
        offset: 0,
        limit: 36,
        includeCounts: true,
      }),
      freshClient.searchVisual({ mode: "gallery", sort: "score", limit: 60 }),
    ]);

    expect(slides.items[0]?.id).toBe("slides-1");
    expect(dataviz.items[0]?.id).toBe("dataviz-1");
    expect(webSection.items[0]?.id).toBe("web-1");
    expect(webBEnd.items[0]?.id).toBe("web-1");
    expect(ds.items[0]?.id).toBe("ds-1");
    expect(visual.items[0]?.id).toBe("visual-1");
    // Every single default UI channel query must hit the disk-hydrated SWR cache with 0 network calls
    expect(fetchMock).toHaveBeenCalledTimes(0);
  });
});
