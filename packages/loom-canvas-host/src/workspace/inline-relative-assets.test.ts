// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import {
  inlineRelativeAssetsInHtml,
  resolveInlinableAssetTarget,
  resolveWorkspaceRelativePath,
  restoreRelativeAssetsInHtml,
} from "./inline-relative-assets";

describe("resolveWorkspaceRelativePath", () => {
  it("resolves ../ and ./ paths relative to the html file directory", () => {
    expect(
      resolveWorkspaceRelativePath("outputs/presentations/deck.html", "../images/hero.png"),
    ).toBe("outputs/images/hero.png");
    expect(resolveWorkspaceRelativePath("outputs/pages/home.html", "./assets/pic.jpg?v=1")).toBe(
      "outputs/pages/assets/pic.jpg",
    );
    expect(resolveWorkspaceRelativePath("index.html", "banner.webp#top")).toBe("banner.webp");
  });

  it("ignores external, data, root-absolute, and escaping paths", () => {
    expect(
      resolveWorkspaceRelativePath("outputs/pages/home.html", "https://example.com/a.png"),
    ).toBeNull();
    expect(
      resolveWorkspaceRelativePath("outputs/pages/home.html", "data:image/png;base64,abc"),
    ).toBeNull();
    expect(
      resolveWorkspaceRelativePath("outputs/pages/home.html", "/api/loom/files/a.png"),
    ).toBeNull();
    expect(resolveWorkspaceRelativePath("outputs/pages/home.html", "#section-1")).toBeNull();
    expect(
      resolveWorkspaceRelativePath("outputs/pages/home.html", "../../../etc/passwd"),
    ).toBeNull();
  });
});

describe("inlineRelativeAssetsInHtml & restoreRelativeAssetsInHtml", () => {
  it("inlines relative <img> and CSS url() assets with caching and restores cleanly on save", async () => {
    const rawHtml = `<!DOCTYPE html>
<html>
<head>
<style>.hero { background-image: url("../images/bg.png"); }</style>
</head>
<body>
  <div class="hero" style="mask-image: url('../images/mask.svg')">
    <img src="../images/hero.png" alt="hero">
    <img src="https://cdn.example.com/external.png" alt="ext">
  </div>
</body>
</html>`;

    const fetchCalls: string[] = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      fetchCalls.push(url);
      if (url.endsWith("hero.png")) {
        return new Response(Uint8Array.from([137, 80, 78, 71]), {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      }
      if (url.endsWith("bg.png")) {
        return new Response(Uint8Array.from([1, 2, 3]), {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      }
      if (url.endsWith("mask.svg")) {
        return new Response("<svg></svg>", {
          status: 200,
          headers: { "content-type": "image/svg+xml" },
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const dataUrlCache = new Map<string, string>();
    const reverseMap = new Map<string, string>();

    const hydrated = await inlineRelativeAssetsInHtml(rawHtml, {
      agentId: "bot-1",
      filePath: "outputs/presentations/deck.html",
      dataUrlCache,
      reverseMap,
      fetcher: fetcher as unknown as typeof fetch,
    });

    expect(fetchCalls).toHaveLength(3);
    expect(hydrated).toContain('src="data:image/png;base64,iVBORw=="');
    expect(hydrated).toContain('data-loom-orig-src="../images/hero.png"');
    expect(hydrated).toContain(
      'url("../images/bg.png")'.replace("../images/bg.png", "data:image/png;base64,AQID"),
    );
    expect(hydrated).toContain('src="https://cdn.example.com/external.png"');

    // Second pass reuses cache without hitting network again.
    await inlineRelativeAssetsInHtml(rawHtml, {
      agentId: "bot-1",
      filePath: "outputs/presentations/deck.html",
      dataUrlCache,
      reverseMap,
      fetcher: fetcher as unknown as typeof fetch,
    });
    expect(fetchCalls).toHaveLength(3);

    const restored = restoreRelativeAssetsInHtml(hydrated, reverseMap);
    expect(restored).not.toContain("data-loom-orig-src");
    expect(restored).not.toContain("data:image/");
    expect(restored).toContain('src="../images/hero.png"');
    expect(restored).toContain('url("../images/bg.png")');
  });

  it("keeps newly uploaded data URLs when user replaces an inlined image", async () => {
    const rawHtml = `<!DOCTYPE html><html><body><img src="../images/old.png" alt="old"></body></html>`;
    const fetcher = vi.fn(
      async () =>
        new Response(Uint8Array.from([1, 2, 3]), {
          status: 200,
          headers: { "content-type": "image/png" },
        }),
    );
    const reverseMap = new Map<string, string>();
    const hydrated = await inlineRelativeAssetsInHtml(rawHtml, {
      agentId: "bot-1",
      filePath: "outputs/pages/home.html",
      reverseMap,
      fetcher: fetcher as unknown as typeof fetch,
    });

    const userReplaced = hydrated.replace(
      /src="data:image\/png;base64,[^"]+"/,
      'src="data:image/jpeg;base64,/9j/USERNEW"',
    );
    const saved = restoreRelativeAssetsInHtml(userReplaced, reverseMap);
    expect(saved).toContain('src="data:image/jpeg;base64,/9j/USERNEW"');
    expect(saved).not.toContain("../images/old.png");
    expect(saved).not.toContain("data-loom-orig-src");
  });

  it("leaves HTML unchanged if fetching a missing image fails", async () => {
    const rawHtml = `<!DOCTYPE html><html><body><img src="../images/missing.png"></body></html>`;
    const fetcher = vi.fn(async () => new Response("Not Found", { status: 404 }));
    const result = await inlineRelativeAssetsInHtml(rawHtml, {
      agentId: "bot-1",
      filePath: "outputs/pages/home.html",
      fetcher: fetcher as unknown as typeof fetch,
    });
    expect(result).toBe(rawHtml);
  });

  it("inlines same-origin /api/loom/files/... and loom-file://... assets and restores them losslessly", async () => {
    const rawHtml = `<!DOCTYPE html>
<html>
<body>
  <img src="/api/loom/files/agent/agent-1/outputs/images/ai-replaced.png" alt="ai">
  <img src="/api/loom/files/personal-asset/asset-9/ver-1" alt="personal">
  <img src="loom-file://agent/agent-1/outputs/images/electron.jpg" alt="electron">
  <img src="/api/loom/files/agent/agent-1/../../secret.png" alt="escape">
</body>
</html>`;

    expect(
      resolveInlinableAssetTarget(
        "outputs/pages/demo.html",
        "/api/loom/files/agent/agent-1/outputs/images/ai-replaced.png",
        "agent-1",
      ),
    ).toEqual({
      cacheKey: "/api/loom/files/agent/agent-1/outputs/images/ai-replaced.png",
      fetchUrl: "/api/loom/files/agent/agent-1/outputs/images/ai-replaced.png",
    });

    expect(
      resolveInlinableAssetTarget(
        "outputs/pages/demo.html",
        "/api/loom/files/agent/agent-1/../../secret.png",
        "agent-1",
      ),
    ).toBeNull();

    const fetchCalls: string[] = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      fetchCalls.push(url);
      if (url.endsWith("ai-replaced.png")) {
        return new Response(Uint8Array.from([137, 80, 78, 71]), {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      }
      if (url.endsWith("ver-1")) {
        return new Response(Uint8Array.from([4, 5, 6]), {
          status: 200,
          headers: { "content-type": "image/webp" },
        });
      }
      if (url.endsWith("electron.jpg")) {
        return new Response(Uint8Array.from([7, 8, 9]), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const reverseMap = new Map<string, string>();
    const hydrated = await inlineRelativeAssetsInHtml(rawHtml, {
      agentId: "agent-1",
      filePath: "outputs/pages/demo.html",
      reverseMap,
      fetcher: fetcher as unknown as typeof fetch,
    });

    expect(fetchCalls).toHaveLength(3);
    expect(hydrated).toContain(
      'data-loom-orig-src="/api/loom/files/agent/agent-1/outputs/images/ai-replaced.png"',
    );
    expect(hydrated).toContain('data-loom-orig-src="/api/loom/files/personal-asset/asset-9/ver-1"');
    expect(hydrated).toContain(
      'data-loom-orig-src="loom-file://agent/agent-1/outputs/images/electron.jpg"',
    );
    expect(hydrated).toContain('src="/api/loom/files/agent/agent-1/../../secret.png"');

    const restored = restoreRelativeAssetsInHtml(hydrated, reverseMap);
    expect(restored).toContain(
      'src="/api/loom/files/agent/agent-1/outputs/images/ai-replaced.png"',
    );
    expect(restored).toContain('src="/api/loom/files/personal-asset/asset-9/ver-1"');
    expect(restored).toContain('src="loom-file://agent/agent-1/outputs/images/electron.jpg"');
    expect(restored).not.toContain("data-loom-orig-src");
    expect(restored).not.toContain("data:image/");
  });

  it("ignores percent-encoded SVG fragment refs like url(%23n) inside inline data URLs", async () => {
    const rawHtml = `<!DOCTYPE html>
<html>
<head>
  <style>
    .grain {
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3C/filter%3E%3Crect filter='url(%23n)'/%3E%3C/svg%3E");
    }
  </style>
</head>
<body><div class="grain"></div></body>
</html>`;
    const fetcher = vi.fn(async () => new Response("Not Found", { status: 404 }));
    const result = await inlineRelativeAssetsInHtml(rawHtml, {
      agentId: "bot-1",
      filePath: "outputs/presentations/deck.html",
      fetcher: fetcher as unknown as typeof fetch,
    });
    expect(fetcher).not.toHaveBeenCalled();
    expect(result).toBe(rawHtml);
  });

  it("rewrites relative, loom-file, and CSS assets to direct HTTP URLs without fetching in http runtime", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const rawHtml = `<!DOCTYPE html>
<html>
<head>
<style>.hero { background-image: url("../images/bg.png"); }</style>
</head>
<body>
  <img src="../images/hero.png" alt="hero">
  <img src="/api/loom/files/agent/bot-1/outputs/images/already.png" alt="already">
  <img src="loom-file://agent/bot-1/outputs/images/local.jpg" alt="local">
  <video poster="../images/poster.jpg"></video>
</body>
</html>`;

    const reverseMap = new Map<string, string>();
    const hydrated = await inlineRelativeAssetsInHtml(rawHtml, {
      agentId: "bot-1",
      filePath: "outputs/pages/demo.html",
      reverseMap,
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(hydrated).not.toContain("data:image/");
    expect(hydrated).toContain('src="/api/loom/files/agent/bot-1/outputs/images/hero.png"');
    expect(hydrated).toContain('data-loom-orig-src="../images/hero.png"');
    expect(hydrated).toContain('url("/api/loom/files/agent/bot-1/outputs/images/bg.png")');
    expect(hydrated).toContain('src="/api/loom/files/agent/bot-1/outputs/images/local.jpg"');
    expect(hydrated).toContain(
      'data-loom-orig-src="loom-file://agent/bot-1/outputs/images/local.jpg"',
    );
    expect(hydrated).toContain('poster="/api/loom/files/agent/bot-1/outputs/images/poster.jpg"');
    expect(hydrated).toContain('data-loom-orig-poster="../images/poster.jpg"');
    // Already-matching same-origin URLs stay untouched without redundant attributes.
    expect(hydrated).toContain(
      '<img src="/api/loom/files/agent/bot-1/outputs/images/already.png" alt="already">',
    );
    expect(hydrated).not.toContain(
      'data-loom-orig-src="/api/loom/files/agent/bot-1/outputs/images/already.png"',
    );

    const restored = restoreRelativeAssetsInHtml(hydrated, reverseMap);
    expect(restored).toContain('src="../images/hero.png"');
    expect(restored).toContain('url("../images/bg.png")');
    expect(restored).toContain('src="loom-file://agent/bot-1/outputs/images/local.jpg"');
    expect(restored).toContain('poster="../images/poster.jpg"');
    expect(restored).toContain('src="/api/loom/files/agent/bot-1/outputs/images/already.png"');
    expect(restored).not.toContain("data-loom-orig-");
    fetchSpy.mockRestore();
  });

  it("preserves user-replaced images when restoring HTTP URL rewritten assets", async () => {
    const rawHtml = `<!DOCTYPE html><html><body>
  <img src="../images/old-a.png" alt="a">
  <img src="../images/old-b.png" alt="b">
</body></html>`;
    const reverseMap = new Map<string, string>();
    const hydrated = await inlineRelativeAssetsInHtml(rawHtml, {
      agentId: "bot-1",
      filePath: "outputs/pages/demo.html",
      mode: "url",
      reverseMap,
    });

    const edited = hydrated
      .replace(
        'src="/api/loom/files/agent/bot-1/outputs/images/old-a.png"',
        'src="data:image/jpeg;base64,/9j/USERDATA"',
      )
      .replace(
        'src="/api/loom/files/agent/bot-1/outputs/images/old-b.png"',
        'src="/api/loom/files/agent/bot-1/outputs/images/new-b.png"',
      );
    const saved = restoreRelativeAssetsInHtml(edited, reverseMap);
    expect(saved).toContain('src="data:image/jpeg;base64,/9j/USERDATA"');
    expect(saved).toContain('src="/api/loom/files/agent/bot-1/outputs/images/new-b.png"');
    expect(saved).not.toContain("../images/old-a.png");
    expect(saved).not.toContain("../images/old-b.png");
    expect(saved).not.toContain("data-loom-orig-");
  });

  it("leaves already-valid space-scoped URLs untouched and restores rewritten ones", async () => {
    window.localStorage.setItem("odb:space-id", "space-1");
    try {
      const rawHtml = `<!DOCTYPE html><html><body>
  <img src="/api/loom/files/agent/bot-1/outputs/images/unscoped.png" alt="u">
  <img src="/api/loom/spaces/space-1/files/agent/bot-1/outputs/images/scoped.png" alt="s">
</body></html>`;
      const reverseMap = new Map<string, string>();
      const hydrated = await inlineRelativeAssetsInHtml(rawHtml, {
        agentId: "bot-1",
        filePath: "outputs/pages/demo.html",
        reverseMap,
      });

      expect(hydrated).toContain(
        'src="/api/loom/spaces/space-1/files/agent/bot-1/outputs/images/unscoped.png"',
      );
      expect(hydrated).toContain(
        'data-loom-orig-src="/api/loom/files/agent/bot-1/outputs/images/unscoped.png"',
      );
      expect(hydrated).toContain(
        '<img src="/api/loom/spaces/space-1/files/agent/bot-1/outputs/images/scoped.png" alt="s">',
      );

      const restored = restoreRelativeAssetsInHtml(hydrated, reverseMap);
      expect(restored).toContain('src="/api/loom/files/agent/bot-1/outputs/images/unscoped.png"');
      expect(restored).toContain(
        'src="/api/loom/spaces/space-1/files/agent/bot-1/outputs/images/scoped.png"',
      );
      expect(restored).not.toContain("data-loom-orig-");
    } finally {
      window.localStorage.removeItem("odb:space-id");
    }
  });
});
