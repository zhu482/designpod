// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { forwardHostEditorKeyDown } from "./host-key-forwarder";

function createKeyEvent(
  key: string,
  opts: {
    target?: EventTarget | null;
    metaKey?: boolean;
    ctrlKey?: boolean;
    shiftKey?: boolean;
    altKey?: boolean;
    code?: string;
  } = {},
): KeyboardEvent {
  const ev = new KeyboardEvent("keydown", {
    key,
    code: opts.code ?? key,
    metaKey: opts.metaKey ?? false,
    ctrlKey: opts.ctrlKey ?? false,
    shiftKey: opts.shiftKey ?? false,
    altKey: opts.altKey ?? false,
    cancelable: true,
    bubbles: true,
  });
  Object.defineProperty(ev, "target", { value: opts.target ?? document.body });
  return ev;
}

describe("forwardHostEditorKeyDown", () => {
  it("forwards Delete and Backspace when a non-body element is selected in detail mode", () => {
    const postHostKey = vi.fn();
    const delEv = createKeyEvent("Delete", { code: "Delete" });
    const stopSpy = vi.spyOn(delEv, "stopPropagation");

    expect(
      forwardHostEditorKeyDown({
        event: delEv,
        selectedTag: "div",
        postHostKey,
      }),
    ).toBe(true);
    expect(delEv.defaultPrevented).toBe(true);
    expect(stopSpy).toHaveBeenCalled();
    expect(postHostKey).toHaveBeenCalledWith({
      t: "hostKey",
      key: "delete",
      meta: false,
      shift: false,
      code: "Delete",
    });

    const bsEv = createKeyEvent("Backspace", { code: "Backspace" });
    expect(
      forwardHostEditorKeyDown({
        event: bsEv,
        selectedTag: "section",
        postHostKey,
      }),
    ).toBe(true);
    expect(postHostKey).toHaveBeenLastCalledWith({
      t: "hostKey",
      key: "backspace",
      meta: false,
      shift: false,
      code: "Backspace",
    });
  });

  it("skips forwarding Delete/Backspace when body or nothing is selected or target is editable", () => {
    const postHostKey = vi.fn();
    expect(
      forwardHostEditorKeyDown({
        event: createKeyEvent("Delete", { code: "Delete" }),
        selectedTag: "body",
        postHostKey,
      }),
    ).toBe(false);
    expect(
      forwardHostEditorKeyDown({
        event: createKeyEvent("Backspace", { code: "Backspace" }),
        selectedTag: undefined,
        postHostKey,
      }),
    ).toBe(false);

    const input = document.createElement("input");
    expect(
      forwardHostEditorKeyDown({
        event: createKeyEvent("Delete", { target: input, code: "Delete" }),
        selectedTag: "div",
        postHostKey,
      }),
    ).toBe(false);

    const composer = document.createElement("div");
    composer.className = "loom-chat-composer";
    const btnInsideComposer = document.createElement("div");
    composer.appendChild(btnInsideComposer);
    expect(
      forwardHostEditorKeyDown({
        event: createKeyEvent("Backspace", { target: btnInsideComposer, code: "Backspace" }),
        selectedTag: "div",
        postHostKey,
      }),
    ).toBe(false);

    expect(postHostKey).not.toHaveBeenCalled();
  });

  it("forwards Cmd/Ctrl+Z undo and Arrow nudge shortcuts cleanly", () => {
    const postHostKey = vi.fn();
    const undoEv = createKeyEvent("z", { metaKey: true, shiftKey: true, code: "KeyZ" });
    expect(
      forwardHostEditorKeyDown({
        event: undoEv,
        selectedTag: "div",
        postHostKey,
      }),
    ).toBe(true);
    expect(postHostKey).toHaveBeenCalledWith({
      t: "hostKey",
      key: "z",
      meta: true,
      shift: true,
      code: "KeyZ",
    });

    const arrowEv = createKeyEvent("ArrowRight", { shiftKey: true, code: "ArrowRight" });
    expect(
      forwardHostEditorKeyDown({
        event: arrowEv,
        selectedTag: "div",
        postHostKey,
      }),
    ).toBe(true);
    expect(postHostKey).toHaveBeenLastCalledWith({
      t: "hostKey",
      key: "arrowright",
      meta: false,
      shift: true,
      code: "ArrowRight",
    });
  });
});
