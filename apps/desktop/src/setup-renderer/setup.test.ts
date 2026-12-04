// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  DesktopLocalStackState,
  DesktopSetup,
  DesktopSetupState,
  RakazoSetup,
} from "@opendesignbot/contracts";
import type { Deferred } from "@opendesignbot/core/test-async";
import { deferred } from "@opendesignbot/core/test-async";
import { afterEach, describe, expect, it, vi } from "vitest";

type DesktopSetupResult = Awaited<ReturnType<RakazoSetup["save"]>>;

const DEFAULT_LOCAL_URL = "http://127.0.0.1:45173";
const CLOUD_URL = "https://app.rakazo.com";
const ZH_LOCALE: RakazoSetup["locale"] = { lang: "zh-CN", dir: "ltr", messages: {} };

const srcDir = path.dirname(fileURLToPath(import.meta.url));
const setupBody = readFileSync(path.join(srcDir, "setup.html"), "utf8").match(
  /<body>([\s\S]*)<\/body>/,
)?.[1];
const setupScript = readFileSync(path.join(srcDir, "setup.js"), "utf8");

function stackState(
  phase: DesktopLocalStackState["phase"],
  overrides: Partial<DesktopLocalStackState> = {},
): DesktopLocalStackState {
  return {
    phase,
    message: null,
    output: [],
    layerBytes: {},
    layerTotals: {},
    imageTag: "v0.0.0",
    ...overrides,
  };
}

function element<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (node === null) throw new Error(`setup.html is missing #${id}`);
  return node as T;
}

async function flush(ticks = 30): Promise<void> {
  for (let i = 0; i < ticks; i += 1) await Promise.resolve();
}

function mount(saved: DesktopSetup | null = null, platform = "darwin") {
  document.body.innerHTML = setupBody ?? "";
  const stateCalls: Array<Deferred<DesktopSetupState>> = [];
  const stackStateCalls: Array<Deferred<DesktopLocalStackState>> = [];
  const pushListeners: Array<(state: DesktopLocalStackState) => void> = [];
  const saves: DesktopSetup[] = [];
  const saveCalls: Array<Deferred<DesktopSetupResult>> = [];
  const links: string[] = [];
  const startResult = deferred<DesktopLocalStackState>();
  let starts = 0;

  const bridge: RakazoSetup = {
    platform,
    locale: ZH_LOCALE,
    state: () => {
      const call = deferred<DesktopSetupState>();
      stateCalls.push(call);
      return call.promise;
    },
    test: () => Promise.resolve({ ok: true, url: DEFAULT_LOCAL_URL }),
    save: (setup) => {
      saves.push(setup);
      const call = deferred<DesktopSetupResult>();
      saveCalls.push(call);
      return call.promise;
    },
    quit: () => Promise.resolve(),
    openLink: (link) => {
      links.push(link);
      return Promise.resolve();
    },
    stack: {
      state: () => {
        const call = deferred<DesktopLocalStackState>();
        stackStateCalls.push(call);
        return call.promise;
      },
      start: () => {
        starts += 1;
        return startResult.promise;
      },
      onChange: (listener) => {
        pushListeners.push(listener);
      },
    },
  };
  (window as { rakazoSetup?: RakazoSetup }).rakazoSetup = bridge;
  new Function(setupScript)();

  stateCalls.shift()?.resolve({ defaultLocalUrl: DEFAULT_LOCAL_URL, cloudUrl: CLOUD_URL, saved });

  return {
    startResult,
    starts: () => starts,
    links,
    saves,
    resolveAppState: (next: DesktopSetup | null = saved) =>
      stateCalls
        .shift()
        ?.resolve({ defaultLocalUrl: DEFAULT_LOCAL_URL, cloudUrl: CLOUD_URL, saved: next }),
    resolveStackState: (state: DesktopLocalStackState) => stackStateCalls.shift()?.resolve(state),
    pushStackState: (state: DesktopLocalStackState) => {
      for (const listener of pushListeners) listener(state);
    },
    resolveSave: (result: DesktopSetupResult) => saveCalls.shift()?.resolve(result),
  };
}

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
  delete (window as { rakazoSetup?: RakazoSetup }).rakazoSetup;
});

describe("Loom local boot splash", () => {
  it("auto-starts the local stack when idle and saves local setup once ready", async () => {
    const ui = mount();
    await flush();

    ui.resolveStackState(stackState("idle"));
    await flush();
    expect(ui.starts()).toBe(1);

    ui.startResult.resolve(stackState("starting"));
    await flush();
    expect(element("stack-phase").textContent).toContain("正在启动本地创意工作室");
    expect(element("recovery-panel").hidden).toBe(true);

    ui.resolveStackState(stackState("ready"));
    await flush();
    ui.resolveAppState(null);
    await flush();

    expect(ui.saves).toEqual([{ mode: "new", serverUrl: DEFAULT_LOCAL_URL }]);
    ui.resolveSave({ ok: true });
    await flush();
  });

  it("shows a minimal recovery card only when local startup fails", async () => {
    const ui = mount();
    await flush();

    ui.resolveStackState(
      stackState("failed", { message: "Port 45173 is in use", output: ["EADDRINUSE"] }),
    );
    await flush();

    expect(element("recovery-panel").hidden).toBe(false);
    expect(element("status").textContent).toContain("Port 45173 is in use");
    expect(element("stack-details").hidden).toBe(false);
    expect(element("retry").textContent).toBe("重试启动");
  });

  it("opens the Docker download link when retrying from docker-missing", async () => {
    const ui = mount();
    await flush();

    ui.resolveStackState(stackState("docker-missing", { message: "Docker not found" }));
    await flush();

    expect(element("recovery-panel").hidden).toBe(false);
    element<HTMLButtonElement>("retry").click();
    await flush();
    expect(ui.links).toEqual(["docker-download"]);
  });
});
