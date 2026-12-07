// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { installBlocksuiteI18n, setBlocksuiteLocale } from "./blocksuite-i18n";

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
}

describe("blocksuite-i18n locale switching", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    setBlocksuiteLocale("zh");
  });

  it("translates BlockSuite widgets to zh and restores original English strings cleanly when setBlocksuiteLocale('en') is called", async () => {
    class MockEditorIconButton extends HTMLElement {
      tooltip = "Bold";
      updated(_changed?: Map<PropertyKey, unknown>) {}
    }
    if (!customElements.get("editor-icon-button")) {
      customElements.define("editor-icon-button", MockEditorIconButton);
    }

    installBlocksuiteI18n();
    setBlocksuiteLocale("zh");

    const root = document.createElement("div");
    root.className = "loom-bs-root";

    const btn = document.createElement("editor-icon-button") as unknown as MockEditorIconButton;
    btn.setAttribute("aria-label", "Bold");
    btn.setAttribute("title", "Copy link");
    const shadow = btn.attachShadow({ mode: "open" });
    const shadowSpan = document.createElement("span");
    shadowSpan.textContent = "Bold";
    shadow.appendChild(shadowSpan);

    const input = document.createElement("input");
    input.setAttribute("placeholder", "Search file or anything...");

    // Floating portal outside .loom-bs-root (e.g. tooltip / slash menu)
    const floatingTooltip = document.createElement("affine-tooltip");
    floatingTooltip.textContent = "More";

    root.append(btn, input);
    document.body.append(root, floatingTooltip);

    btn.updated(new Map());
    await flushMicrotasks();
    // Trigger full root + portal translation via locale re-apply
    setBlocksuiteLocale("en");
    setBlocksuiteLocale("zh");

    expect(btn.tooltip).toBe("加粗");
    expect(btn.getAttribute("aria-label")).toBe("加粗");
    expect(btn.getAttribute("title")).toBe("复制链接");
    expect(shadowSpan.textContent).toBe("加粗");
    expect(input.getAttribute("placeholder")).toBe("搜索模板或内容…");
    expect(floatingTooltip.textContent).toBe("更多");

    // Switch back to English and verify full restoration
    setBlocksuiteLocale("en");

    expect(btn.tooltip).toBe("Bold");
    expect(btn.getAttribute("aria-label")).toBe("Bold");
    expect(btn.getAttribute("title")).toBe("Copy link");
    expect(shadowSpan.textContent).toBe("Bold");
    expect(input.getAttribute("placeholder")).toBe("Search file or anything...");
    expect(floatingTooltip.textContent).toBe("More");
  });

  it("preserves subsequent Lit updates made after restoring English", async () => {
    class MockMenuBtn extends HTMLElement {
      tooltip = "Italic";
      updated(_changed?: Map<PropertyKey, unknown>) {}
    }
    if (!customElements.get("editor-menu-button")) {
      customElements.define("editor-menu-button", MockMenuBtn);
    }

    installBlocksuiteI18n();
    setBlocksuiteLocale("zh");

    const root = document.createElement("div");
    root.className = "loom-bs-root";
    const menuBtn = document.createElement("editor-menu-button") as unknown as MockMenuBtn;
    menuBtn.textContent = "Heading 1";
    root.appendChild(menuBtn);
    document.body.appendChild(root);

    menuBtn.updated(new Map());
    await flushMicrotasks();
    expect(menuBtn.tooltip).toBe("斜体");
    expect(menuBtn.textContent).toBe("一级标题");

    setBlocksuiteLocale("en");
    expect(menuBtn.tooltip).toBe("Italic");
    expect(menuBtn.textContent).toBe("Heading 1");

    // Lit later updates the label dynamically while still in English mode
    menuBtn.tooltip = "Underline";
    menuBtn.textContent = "Heading 2";
    menuBtn.updated(new Map());
    await flushMicrotasks();

    expect(menuBtn.tooltip).toBe("Underline");
    expect(menuBtn.textContent).toBe("Heading 2");
  });
});
