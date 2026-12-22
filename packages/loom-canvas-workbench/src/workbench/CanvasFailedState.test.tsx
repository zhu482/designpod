// @vitest-environment jsdom

import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CanvasFailedState, humanizeCanvasFailureReason } from "./CanvasFailedState";
import { CanvasWorkflowStepBadge, resolveWorkflowStepFailure } from "./CanvasWorkflowStepBadge";

describe("humanizeCanvasFailureReason", () => {
  it("maps 502/503/504 gateway errors to a calm retry message", () => {
    expect(humanizeCanvasFailureReason("Loom API 502")).toBe("服务连接暂时中断，请重试");
    expect(humanizeCanvasFailureReason("504 Gateway Timeout")).toBe("服务连接暂时中断，请重试");
    expect(humanizeCanvasFailureReason("Error: Failed to fetch")).toBe("服务连接暂时中断，请重试");
  });

  it("maps timeout, rate limit, auth, and generic errors cleanly", () => {
    expect(humanizeCanvasFailureReason("Request timed out after 120s")).toBe(
      "服务响应超时，本次未扣除额度",
    );
    expect(humanizeCanvasFailureReason("后台生成已中断或超时，请重新生成")).toBe(
      "后台生成意外中断，请重试",
    );
    expect(humanizeCanvasFailureReason("HTTP 429 Too Many Requests")).toBe(
      "请求频率受限，请稍后再试",
    );
    expect(humanizeCanvasFailureReason("Unauthorized API key")).toBe("模型通道未就绪，请检查设置");
    expect(
      humanizeCanvasFailureReason("Codex CLI 生图退出码 null: Reading prompt from stdin"),
    ).toBe("生成服务执行异常，请重试");
    expect(humanizeCanvasFailureReason("spawn claude ENOENT")).toBe("生成服务执行异常，请重试");
    expect(humanizeCanvasFailureReason("")).toBe("本次生成未能完成，请重试");
  });
});

describe("CanvasFailedState", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("renders unified 03.html ticket failed card with error badge and zero glow blobs", () => {
    const onRetry = vi.fn();

    act(() => {
      root.render(<CanvasFailedState kind="storyboard" error="Loom API 502" onRetry={onRetry} />);
    });

    const alert = container.querySelector('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(alert?.textContent).toContain("生成未能完成");
    expect(alert?.textContent).toContain("服务连接暂时中断，请重试");
    expect(alert?.textContent).not.toContain("错误详情");
    expect(container.querySelector(".loom-canvas-failed-badge")).not.toBeNull();
    expect(container.querySelector(".loom-canvas-failed-glow-lavender")).toBeNull();
    expect(container.querySelector(".loom-canvas-failed-glow-apricot")).toBeNull();

    const retryButton = container.querySelector<HTMLButtonElement>(".loom-canvas-failed-retry");
    expect(retryButton?.textContent).toContain("重新生成");

    act(() => {
      retryButton?.click();
    });
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("renders compact bottom failed pill for cards preserving previous preview", () => {
    const onRetry = vi.fn();

    act(() => {
      root.render(<CanvasFailedState compact kind="page" error="timeout" onRetry={onRetry} />);
    });

    const compact = container.querySelector(".loom-canvas-failed-compact");
    expect(compact).not.toBeNull();
    expect(compact?.textContent).toContain("服务响应超时，本次未扣除额度");

    const retryButton = container.querySelector<HTMLButtonElement>(
      ".loom-canvas-failed-compact-retry",
    );
    act(() => {
      retryButton?.click();
    });
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("CanvasWorkflowStepBadge keeps only status pill on failure without duplicate errorBar or retry button", () => {
    const onRetryStep = vi.fn();

    act(() => {
      root.render(
        <CanvasWorkflowStepBadge
          info={{
            roleLabel: "生图步骤",
            status: "failed",
            stepId: "step-1",
            error: "Codex CLI 生图退出码 null",
            onRetryStep,
          }}
        />,
      );
    });

    expect(container.textContent).toContain("执行失败");
    expect(container.textContent).not.toContain("Codex CLI");
    expect(container.querySelector("button")).toBeNull();
  });

  it("resolveWorkflowStepFailure exposes workflow error and step-level retry callback for artifact cards", () => {
    const onRetryStep = vi.fn();
    const resolved = resolveWorkflowStepFailure({
      roleLabel: "画布产物",
      status: "failed",
      stepId: "wfr-1::n-preview",
      error: "Request aborted",
      onRetryStep,
    });
    expect(resolved.failed).toBe(true);
    expect(resolved.running).toBe(false);
    expect(resolved.error).toBe("Request aborted");
    resolved.onRetry?.();
    expect(onRetryStep).toHaveBeenCalledWith("wfr-1::n-preview");
  });
});
