// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { replaceHtmlImageBySelectorOrSrc } from "./webpage-dom-editor";

describe("replaceHtmlImageBySelectorOrSrc", () => {
  it("replaces static HTML <img> by CSS selector", () => {
    const html = `<!doctype html><html><body><section id="home"><figure><img src="/api/loom/files/agent/a1/outputs/images/old.png" alt="hero"></figure></section></body></html>`;
    const next = replaceHtmlImageBySelectorOrSrc(html, {
      selector: "#home > figure > img",
      originalSrc: "/api/loom/files/agent/a1/outputs/images/old.png",
      nextSrc: "/api/loom/files/agent/a1/outputs/images/new.png",
    });
    expect(next).not.toBeNull();
    expect(next).toContain("/api/loom/files/agent/a1/outputs/images/new.png");
    expect(next).not.toContain("old.png");
  });

  it("replaces JS-injected image URLs inside <script> even when selector is absent in static DOM", () => {
    const html = `<!doctype html><html><body><section id="home"><a class="primary">Explore</a></section><script>const assets={evolution:{src:'/api/loom/files/agent/a1/outputs/images/hero-v1.png'}};$('#home').innerHTML='<figure><img src="'+assets.evolution.src+'"></figure>';</script></body></html>`;
    const next = replaceHtmlImageBySelectorOrSrc(html, {
      selector: "#home > figure > img",
      originalSrc: "http://127.0.0.1:5173/api/loom/files/agent/a1/outputs/images/hero-v1.png",
      nextSrc: "/api/loom/files/agent/a1/outputs/images/hero-v2.png",
    });
    expect(next).not.toBeNull();
    expect(next).toContain("src:'/api/loom/files/agent/a1/outputs/images/hero-v2.png'");
    expect(next).not.toContain("hero-v1.png");

    // Subsequent regeneration replaces v2 -> v3 cleanly
    const third = replaceHtmlImageBySelectorOrSrc(next!, {
      selector: "#home > figure > img",
      originalSrc: "/api/loom/files/agent/a1/outputs/images/hero-v2.png",
      nextSrc: "/api/loom/files/agent/a1/outputs/images/hero-v3.png",
    });
    expect(third).toContain("hero-v3.png");
    expect(third).not.toContain("hero-v2.png");
  });

  it("replaces relative ../images/ references matched from canonical /api/loom/files/ URL", () => {
    const html = `<!doctype html><html><body><script>const imgs=['../images/cat.png'];</script></body></html>`;
    const next = replaceHtmlImageBySelectorOrSrc(html, {
      selector: "#gallery img",
      originalSrc: "http://127.0.0.1:5173/api/loom/files/agent/a1/outputs/images/cat.png",
      nextSrc: "/api/loom/files/agent/a1/outputs/images/cat-v2.png",
    });
    expect(next).toContain("'/api/loom/files/agent/a1/outputs/images/cat-v2.png'");
    expect(next).not.toContain("../images/cat.png");
  });
});
