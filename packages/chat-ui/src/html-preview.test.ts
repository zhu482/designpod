import { describe, expect, it } from "vitest";
import { buildPreviewSrcDoc, isHtmlPreviewFence, isPreviewableHtmlDocument } from "./html-preview";

describe("html-preview helpers", () => {
  it("recognizes html preview fence languages case-insensitively", () => {
    expect(isHtmlPreviewFence("html")).toBe(true);
    expect(isHtmlPreviewFence("HTML")).toBe(true);
    expect(isHtmlPreviewFence("htm")).toBe(true);
    expect(isHtmlPreviewFence("html-preview")).toBe(true);
    expect(isHtmlPreviewFence("tsx")).toBe(false);
    expect(isHtmlPreviewFence("")).toBe(false);
  });

  it("ignores tiny snippets and promotes self-contained HTML cards or documents", () => {
    expect(isPreviewableHtmlDocument("<div>hi</div>")).toBe(false);
    expect(isPreviewableHtmlDocument("<span>hello world</span>")).toBe(false);
    expect(
      isPreviewableHtmlDocument(
        '<section class="hero"><h1>新品发布</h1><button>了解</button></section>',
      ),
    ).toBe(true);
    expect(
      isPreviewableHtmlDocument("<!doctype html><html><body><main>Loom</main></body></html>"),
    ).toBe(true);
  });

  it("passes full documents through untouched and wraps fragments in a standalone shell", () => {
    const full = "<!doctype html><html><body><h1>Full</h1></body></html>";
    expect(buildPreviewSrcDoc(full)).toBe(full);

    const fragment = '<section class="card"><h2>Preview Card</h2></section>';
    const wrapped = buildPreviewSrcDoc(fragment);
    expect(wrapped).toContain("<!doctype html>");
    expect(wrapped).toContain(fragment);
    expect(wrapped).toContain('<meta name="viewport"');
  });
});
