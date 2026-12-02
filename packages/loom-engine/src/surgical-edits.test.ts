import { describe, expect, it } from "vitest";
import {
  editPresentationSlide,
  patchWebpageHtml,
  updateReasoningWhiteboard,
} from "./surgical-edits.js";

const SAMPLE_DECK = `<!doctype html><html><body>
<section class="loom-slide" data-loom-slide="1" data-slide-id="slide-1" data-slide-title="封面">
  <h1>Cover</h1>
</section>
<section class="loom-slide" data-loom-slide="2" data-slide-id="slide-2" data-slide-title="目录">
  <h2>Agenda</h2>
</section>
</body></html>`;

describe("editPresentationSlide", () => {
  it("updates slide body, title, and speaker notes with escaped attributes", () => {
    const res = editPresentationSlide(SAMPLE_DECK, {
      action: "update",
      slideIndex: 2,
      title: '核心"亮点" & 节奏',
      bodyHtml: "<h2>New Agenda</h2><p>Updated</p>",
      speakerNotes: 'Say "Hello" & pause <2s>',
    });

    expect(res.slideIndex).toBe(2);
    expect(res.slideCount).toBe(2);
    expect(res.html).toContain('data-slide-title="核心&quot;亮点&quot; &amp; 节奏"');
    expect(res.html).toContain('data-speaker-notes="Say &quot;Hello&quot; &amp; pause &lt;2s&gt;"');
    expect(res.html).toContain("<h2>New Agenda</h2><p>Updated</p>");
    expect(res.html).toContain("<h1>Cover</h1>");
  });

  it("adds a slide after an anchor and prevents deleting the last slide", () => {
    const added = editPresentationSlide(SAMPLE_DECK, {
      action: "add",
      slideIndex: 1,
      title: "过渡页",
      bodyHtml: "<h2>Bridge</h2>",
      speakerNotes: "Keep it brief",
    });
    expect(added.slideIndex).toBe(2);
    expect(added.slideCount).toBe(3);
    expect(added.html.indexOf("Bridge")).toBeGreaterThan(added.html.indexOf("Cover"));
    expect(added.html.indexOf("Bridge")).toBeLessThan(added.html.indexOf("Agenda"));

    const deleted = editPresentationSlide(added.html, { action: "delete", slideIndex: 2 });
    expect(deleted.slideCount).toBe(2);
    expect(deleted.html).not.toContain("Bridge");

    const singleDeck = `<section class="loom-slide" data-loom-slide="1"><h1>Only</h1></section>`;
    expect(() => editPresentationSlide(singleDeck, { action: "delete", slideIndex: 1 })).toThrow(
      /last remaining slide/i,
    );
  });
});

describe("patchWebpageHtml", () => {
  it("replaces an exact snippet or appends before </body> or EOF", () => {
    const html = "<html><body><header>Old</header><main>Body</main></body></html>";
    const replaced = patchWebpageHtml(html, {
      find: "<header>Old</header>",
      replace: "<header>New</header>",
    });
    expect(replaced.mode).toBe("replace");
    expect(replaced.html).toContain("<header>New</header><main>Body</main>");

    const appended = patchWebpageHtml(replaced.html, {
      appendBody: "<footer>Foot</footer>",
    });
    expect(appended.mode).toBe("append_body");
    expect(appended.html).toContain("<footer>Foot</footer>\n</body>");

    const fallback = patchWebpageHtml("<main>NoBodyTag</main>", {
      appendBody: "<footer>End</footer>",
    });
    expect(fallback.html).toBe("<main>NoBodyTag</main>\n<footer>End</footer>");
  });

  it("throws when target snippet is missing", () => {
    expect(() =>
      patchWebpageHtml("<html><body>Hi</body></html>", { find: "Missing", replace: "X" }),
    ).toThrow(/not found/i);
  });
});

describe("updateReasoningWhiteboard", () => {
  it("appends notes cleanly even on empty/malformed JSON and supports full markdown override", () => {
    const first = updateReasoningWhiteboard("{bad-json", {
      title: "产品思路",
      addNote: "先收敛主视觉",
    });
    const parsed1 = JSON.parse(first.json) as {
      aiAddedNotes: Array<{ text: string }>;
      aiContextMarkdown: string;
    };
    expect(first.notesCount).toBe(1);
    expect(parsed1.aiAddedNotes[0]?.text).toBe("先收敛主视觉");
    expect(parsed1.aiContextMarkdown).toBe("# 产品思路\n\n- 先收敛主视觉");

    const second = updateReasoningWhiteboard(first.json, {
      addNote: "再做响应式适配",
      markdown: "# 重写总结\n\n已完成定稿",
    });
    const parsed2 = JSON.parse(second.json) as {
      aiAddedNotes: Array<{ text: string }>;
      aiContextMarkdown: string;
    };
    expect(second.notesCount).toBe(2);
    expect(parsed2.aiContextMarkdown).toBe("# 重写总结\n\n已完成定稿");
  });
});
