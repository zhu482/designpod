// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useConfirm } from "./confirm-dialog";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("useConfirm", () => {
  it("resolves true when the confirm action is clicked and closes the dialog", async () => {
    const results: boolean[] = [];

    function Harness() {
      const { confirm, dialog } = useConfirm("取消");
      return (
        <>
          <button
            type="button"
            data-testid="trigger"
            onClick={() => {
              void confirm({
                title: "删除项目？",
                description: "不可恢复",
                confirmLabel: "确认删除",
              }).then((ok) => results.push(ok));
            }}
          >
            Trigger
          </button>
          {dialog}
        </>
      );
    }

    await act(async () => root.render(<Harness />));
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="trigger"]')?.click();
    });

    const confirmBtn = document.body.querySelector<HTMLButtonElement>(
      '[data-slot="alert-dialog-action"]',
    );
    expect(confirmBtn?.textContent).toBe("确认删除");

    await act(async () => {
      confirmBtn?.click();
    });

    expect(results).toEqual([true]);
    expect(document.body.querySelector('[data-slot="alert-dialog-action"]')).toBeNull();
  });

  it("resolves false when the cancel action is clicked", async () => {
    const results: boolean[] = [];

    function Harness() {
      const { confirm, dialog } = useConfirm("取消");
      return (
        <>
          <button
            type="button"
            data-testid="trigger"
            onClick={() => {
              void confirm({
                title: "删除项目？",
                confirmLabel: "确认删除",
              }).then((ok) => results.push(ok));
            }}
          >
            Trigger
          </button>
          {dialog}
        </>
      );
    }

    await act(async () => root.render(<Harness />));
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="trigger"]')?.click();
    });

    const cancelBtn = document.body.querySelector<HTMLButtonElement>(
      '[data-slot="alert-dialog-cancel"]',
    );
    expect(cancelBtn?.textContent).toBe("取消");

    await act(async () => {
      cancelBtn?.click();
    });

    expect(results).toEqual([false]);
  });

  it("resolves false if unmounted while a confirmation is pending", async () => {
    let pending: Promise<boolean> | null = null;

    function Harness() {
      const { confirm, dialog } = useConfirm("取消");
      return (
        <>
          <button
            type="button"
            data-testid="trigger"
            onClick={() => {
              pending = confirm({ title: "删除？", confirmLabel: "删除" });
            }}
          >
            Trigger
          </button>
          {dialog}
        </>
      );
    }

    await act(async () => root.render(<Harness />));
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="trigger"]')?.click();
    });
    expect(pending).not.toBeNull();

    await act(async () => root.unmount());
    await expect(pending).resolves.toBe(false);
  });
});
