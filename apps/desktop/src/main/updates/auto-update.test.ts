import type { Deferred } from "@designpod/core/test-async";
import { deferred } from "@designpod/core/test-async";
import { describe, expect, it, vi } from "vitest";
import { reportDesktopError } from "../system/monitoring.js";
import type { ElectronAutoUpdater, UpdaterEvent } from "./auto-update.js";
import {
  BACKGROUND_CHECK_INTERVAL_MS,
  classifyUpdaterFailure,
  DesktopUpdateController,
  FOCUS_CHECK_COOLDOWN_MS,
  INSTALL_BEFORE_QUIT_TIMEOUT_MS,
  initialUpdateState,
  MIN_CHECK_INTERVAL_MS,
  reduceUpdateState,
  shouldCheck,
  updaterSupport,
} from "./auto-update.js";
import { SignatureUnreachableError } from "./linux-update-signature.js";

vi.mock("../system/monitoring.js", () => ({ reportDesktopError: vi.fn() }));

const NOW = "2026-08-22T12:00:00.000Z";
const packaged = { packaged: true, version: "0.1.0" };
const clock = { now: () => 1_000, iso: () => NOW };

function apply(events: UpdaterEvent[], env = packaged) {
  return events.reduce(
    (state, event) => reduceUpdateState(state, event, NOW),
    initialUpdateState(env),
  );
}

function fakeUpdater(overrides: Partial<ElectronAutoUpdater> = {}) {
  const listeners = new Map<string, (payload: unknown) => void>();
  const updater: ElectronAutoUpdater = {
    autoDownload: true,
    autoInstallOnAppQuit: false,
    autoRunAppAfterInstall: true,
    allowDowngrade: true,
    allowPrerelease: true,
    disableWebInstaller: false,
    on: vi.fn((event, listener) => {
      listeners.set(event, listener);
      return updater;
    }),
    checkForUpdates: vi.fn(async () => undefined),
    downloadUpdate: vi.fn(async () => undefined),
    quitAndInstall: vi.fn(),
    ...overrides,
  };
  return {
    updater,
    emit(event: string, payload?: unknown) {
      listeners.get(event)?.(payload);
    },
  };
}

describe("updaterSupport", () => {
  it("only runs in an installed build that has not opted out", () => {
    expect(updaterSupport(packaged).supported).toBe(true);
    expect(updaterSupport({ packaged: false, version: "0.1.0" }).supported).toBe(false);
    expect(updaterSupport({ ...packaged, disabled: true }).supported).toBe(false);
  });

  it("starts unsupported builds in a state that explains itself", () => {
    const state = initialUpdateState({ packaged: false, version: "0.1.0" });
    expect(state).toMatchObject({ phase: "unsupported", currentVersion: "0.1.0" });
    expect(state.message).toContain("installed build");
  });
});

describe("classifyUpdaterFailure", () => {
  it("treats a repository with no releases as an absent feed, not a fault", () => {
    for (const message of [
      "HttpError: 404 Not Found",
      "Cannot find latest.yml in the latest release",
      "No published versions on GitHub",
    ]) {
      expect(classifyUpdaterFailure(new Error(message)).kind, message).toBe("no-releases");
    }
  });

  it("stays silent when the machine is simply offline", () => {
    for (const message of [
      "getaddrinfo ENOTFOUND github.com",
      "net::ERR_INTERNET_DISCONNECTED",
      "HttpError: 618 \nData:\n<title>618 jwt:expired</title>",
      "Download stalled after 30000ms",
      "Incomplete download: received 10 of 100 bytes",
      "fetch failed",
      "socket hang up",
      "The request timed out.",
    ]) {
      expect(classifyUpdaterFailure(new Error(message)), message).toEqual({
        kind: "offline",
        message: null,
      });
    }
  });

  it("stays silent when the release host fails or rate limits the feed", () => {
    for (const statusCode of [429, 500, 502, 503]) {
      const error = Object.assign(new Error(`${statusCode} \nmethod: GET url: <feed>`), {
        statusCode,
      });
      expect(classifyUpdaterFailure(error)).toEqual({ kind: "offline", message: null });
    }
    const forbidden = Object.assign(new Error("403 \nmethod: GET url: <feed>"), {
      statusCode: 403,
    });
    expect(classifyUpdaterFailure(forbidden).kind).toBe("other");
  });

  it("treats an unreachable Linux signature fetch as offline, not a fault", () => {
    expect(classifyUpdaterFailure(new SignatureUnreachableError())).toEqual({
      kind: "offline",
      message: null,
    });
  });

  it("keeps an HTTP error from the Linux signature URL a reported fault", () => {
    for (const status of [403, 410, 500]) {
      expect(classifyUpdaterFailure(new SignatureUnreachableError({ status })).kind).toBe("other");
    }
  });

  it("surfaces signing failures without leaking the updater's raw URL or path", () => {
    const failure = classifyUpdaterFailure(
      new Error("Code signature at https://private.invalid/update.zip did not pass validation"),
    );
    expect(failure.kind).toBe("signature");
    expect(failure.message).toContain("could not be verified");
    expect(failure.message).not.toContain("private.invalid");
  });

  it("tells the user how to fix a read-only install or a full disk", () => {
    for (const message of [
      "Cannot update while running on a read-only volume. The application is on a…",
      "Cannot update inside AppTranslocation/ABCD/d/DesignPod.app",
      "Could not create staging directory",
      "EACCES: permission denied, rename '/Applications/DesignPod.app'",
    ]) {
      expect(classifyUpdaterFailure(new Error(message)), message).toEqual({
        kind: "read-only",
        message: "Move DesignPod to Applications to install updates.",
      });
    }
    for (const message of [
      "ditto: /private/update/DesignPod.app/x.js.map: No space left on device\nditto: Couldn't read pkzip signature.",
      "未能完成该操作。设备上无剩余空间: 设备上无剩余空间",
      "No se pudo completar la operación. No queda espacio en el dispositivo: No queda espacio en el dispositivo",
    ]) {
      expect(classifyUpdaterFailure(new Error(message)), message).toEqual({
        kind: "disk-full",
        message: "Free up disk space to install updates.",
      });
    }
  });

  it("classifies missing architecture packages as unsupported-arch", () => {
    for (const message of ["ZIP file not provided: []", "ERR_UPDATER_ZIP_FILE_NOT_FOUND"]) {
      expect(classifyUpdaterFailure(new Error(message)), message).toEqual({
        kind: "unsupported-arch",
        message:
          "This update is not available for this Mac architecture. Download the latest build manually.",
      });
    }
    expect(
      apply([
        { type: "check-start" },
        { type: "failed", error: new Error("ZIP file not provided: []"), userInitiated: true },
      ]),
    ).toMatchObject({
      phase: "unsupported",
      message:
        "This update is not available for this Mac architecture. Download the latest build manually.",
    });
  });

  it("keeps unclassified updater detail out of the renderer bridge", () => {
    const failure = classifyUpdaterFailure(new Error("disk full at /Users/example/private"));
    expect(failure).toEqual({
      kind: "other",
      message: "The update could not be completed. Try again later.",
    });
  });
});

describe("reduceUpdateState", () => {
  it("walks from a check to a downloaded release", () => {
    const state = apply([
      { type: "check-start" },
      { type: "available", version: "0.2.0" },
      { type: "download-start" },
      { type: "progress", percent: 42.6 },
      { type: "downloaded", version: "0.2.0" },
    ]);
    expect(state).toMatchObject({
      phase: "ready",
      availableVersion: "0.2.0",
      percent: 100,
    });
    expect(state.message).toBeNull();
  });

  it("clamps progress to a percentage while downloading", () => {
    expect(
      apply([
        { type: "available", version: "0.2.0" },
        { type: "progress", percent: -5 },
      ]).percent,
    ).toBe(0);
    expect(
      apply([
        { type: "available", version: "0.2.0" },
        { type: "download-start" },
        { type: "progress", percent: 250 },
      ]).percent,
    ).toBe(100);
  });

  it("ignores progress outside an active download", () => {
    expect(apply([{ type: "progress", percent: 40 }])).toMatchObject({
      phase: "idle",
      percent: null,
    });
    expect(
      apply([
        { type: "check-start" },
        { type: "failed", error: new Error("network down"), userInitiated: true },
        { type: "progress", percent: 50 },
      ]),
    ).toMatchObject({ phase: "error", percent: null });
  });

  it("clears an offer when a completed check finds nothing", () => {
    const state = apply([
      { type: "available", version: "0.2.0" },
      { type: "check-start" },
      { type: "not-available" },
    ]);
    expect(state).toMatchObject({ phase: "idle", availableVersion: null, checkedAt: NOW });
  });

  it("goes quiet on a missing feed instead of nagging every launch", () => {
    const state = apply([
      { type: "check-start" },
      { type: "failed", error: new Error("HttpError: 404 Not Found"), userInitiated: false },
    ]);
    expect(state.phase).toBe("unsupported");
    expect(state.message).toContain("No desktop releases");
    expect(reduceUpdateState(state, { type: "check-start" }, NOW)).toBe(state);
    expect(shouldCheck(state, 10_000_000, 0)).toBe(false);
  });

  it("keeps a verified download when the updater emits a late failure", () => {
    const ready = apply([
      { type: "downloaded", version: "0.2.0" },
      { type: "failed", error: new Error("socket hang up"), userInitiated: false },
    ]);
    expect(ready).toMatchObject({ phase: "ready", availableVersion: "0.2.0", percent: 100 });
  });

  it("keeps a verified download ready after an install failure", () => {
    const failed = apply([
      { type: "downloaded", version: "0.2.0" },
      {
        type: "failed",
        error: new Error("quitAndInstall failed"),
        userInitiated: true,
        installFailed: true,
      },
    ]);
    expect(failed).toMatchObject({
      phase: "ready",
      availableVersion: "0.2.0",
      message: "The update could not be completed. Try again later.",
    });
  });

  it("does not let a stray check-start interrupt an in-flight download", () => {
    const downloading = apply([
      { type: "download-start" },
      { type: "progress", percent: 40 },
      { type: "check-start" },
    ]);
    expect(downloading).toMatchObject({ phase: "downloading", percent: 40 });
  });

  it("says nothing about being offline unless the user asked", () => {
    const offline = new Error("getaddrinfo ENOTFOUND github.com");
    expect(apply([{ type: "failed", error: offline, userInitiated: false }]).message).toBeNull();
    expect(apply([{ type: "failed", error: offline, userInitiated: true }]).message).toContain(
      "Could not reach",
    );
  });

  it("stops checking from a read-only volume until the app is moved", () => {
    const readOnly = new Error("Cannot update while running on a read-only volume.");
    expect(
      apply([{ type: "check-start" }, { type: "failed", error: readOnly, userInitiated: false }]),
    ).toMatchObject({
      phase: "unsupported",
      message: "Move DesignPod to Applications to install updates.",
    });
  });

  it("reports other failures with a safe generic message", () => {
    const state = apply([{ type: "failed", error: new Error("disk full"), userInitiated: false }]);
    expect(state).toMatchObject({
      phase: "error",
      message: "The update could not be completed. Try again later.",
    });
  });
});

describe("shouldCheck", () => {
  it("allows the first check and then rate-limits", () => {
    const idle = initialUpdateState(packaged);
    expect(shouldCheck(idle, 1_000, 0)).toBe(true);
    expect(shouldCheck(idle, 1_000, 900)).toBe(false);
    expect(shouldCheck(idle, MIN_CHECK_INTERVAL_MS + 1_000, 1_000)).toBe(true);
  });

  it("does not replace work, an available update, or a downloaded update", () => {
    for (const state of [
      apply([{ type: "check-start" }]),
      apply([{ type: "available", version: "0.2.0" }]),
      apply([{ type: "download-start" }]),
      apply([{ type: "downloaded", version: "0.2.0" }]),
    ]) {
      expect(shouldCheck(state, 10_000_000, 0)).toBe(false);
    }
  });

  it("lets a manual check retry immediately after an error while throttling background checks", () => {
    const errored = apply([
      { type: "check-start" },
      { type: "failed", error: new Error("unexpected boom"), userInitiated: true },
    ]);
    expect(shouldCheck(errored, 1_000, 1_000, { userInitiated: true })).toBe(true);
    expect(shouldCheck(errored, 1_000, 1_000, { userInitiated: false })).toBe(false);
  });

  it("lets a manual check retry after an empty feed when the install supports updates", () => {
    const absent = apply([
      { type: "check-start" },
      { type: "failed", error: new Error("HttpError: 404 Not Found"), userInitiated: false },
    ]);
    expect(
      shouldCheck(absent, 1_000, 1_000, {
        userInitiated: true,
        environmentSupportsUpdates: true,
      }),
    ).toBe(true);
    expect(
      shouldCheck(absent, 1_000, 1_000, {
        userInitiated: true,
        environmentSupportsUpdates: false,
      }),
    ).toBe(false);
  });
});

describe("DesktopUpdateController", () => {
  it("locks the updater to stable, upgrade-only, signed installer behavior", async () => {
    const fake = fakeUpdater();
    const controller = new DesktopUpdateController(packaged, async () => fake.updater, clock);

    await controller.check(false);

    expect(fake.updater).toMatchObject({
      autoDownload: false,
      autoInstallOnAppQuit: true,
      allowPrerelease: false,
      allowDowngrade: false,
      disableWebInstaller: true,
    });
  });

  it("serializes concurrent checks across the asynchronous updater load", async () => {
    const check = deferred();
    const fake = fakeUpdater({ checkForUpdates: vi.fn(() => check.promise) });
    const controller = new DesktopUpdateController(packaged, async () => fake.updater, clock);

    const first = controller.check(false);
    const second = controller.check(true);
    await vi.waitFor(() => expect(fake.updater.checkForUpdates).toHaveBeenCalledTimes(1));
    expect(second).toBe(first);
    check.resolve();
    await first;
  });

  it("automatically downloads one verified stable update and tracks progress", async () => {
    let fake: ReturnType<typeof fakeUpdater>;
    fake = fakeUpdater({
      checkForUpdates: vi.fn(async () => {
        fake.emit("checking-for-update");
        fake.emit("update-available", { version: "0.2.0" });
      }),
      downloadUpdate: vi.fn(async () => {
        fake.emit("download-progress", { percent: 48.8 });
        fake.emit("update-downloaded", { version: "0.2.0" });
      }),
    });
    const controller = new DesktopUpdateController(packaged, async () => fake.updater, clock);

    await controller.check(false);
    await vi.waitFor(() => expect(fake.updater.downloadUpdate).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(controller.state().phase).toBe("ready"));
    expect(controller.state()).toMatchObject({
      availableVersion: "0.2.0",
      percent: 100,
    });
  });

  it("tells subscribers about each step so the menu can show progress", async () => {
    let fake: ReturnType<typeof fakeUpdater>;
    fake = fakeUpdater({
      checkForUpdates: vi.fn(async () => {
        fake.emit("checking-for-update");
        fake.emit("update-available", { version: "0.2.0" });
      }),
      downloadUpdate: vi.fn(async () => {
        fake.emit("download-progress", { percent: 40 });
        fake.emit("update-downloaded", { version: "0.2.0" });
      }),
    });
    const controller = new DesktopUpdateController(packaged, async () => fake.updater, clock);
    const seen: string[] = [];
    controller.subscribe((state) => seen.push(`${state.phase}:${state.percent ?? "-"}`));

    await controller.check(true);
    await vi.waitFor(() => expect(controller.state().phase).toBe("ready"));

    expect(seen).toEqual([
      "checking:-",
      "available:-",
      "downloading:0",
      "downloading:40",
      "ready:100",
    ]);
  });

  it("joins manual downloads to the automatic download already in flight", async () => {
    const download = deferred();
    let fake: ReturnType<typeof fakeUpdater>;
    fake = fakeUpdater({
      checkForUpdates: vi.fn(async () => {
        fake.emit("checking-for-update");
        fake.emit("update-available", { version: "0.2.0" });
      }),
      downloadUpdate: vi.fn(() => download.promise),
    });
    const controller = new DesktopUpdateController(packaged, async () => fake.updater, clock);

    await controller.check(false);
    const first = controller.download();
    const second = controller.download();
    expect(second).toBe(first);
    expect(fake.updater.downloadUpdate).toHaveBeenCalledTimes(1);
    download.resolve();
    await first;
  });

  it("does not treat later background failures as user-requested", async () => {
    let now = 1_000;
    let fake: ReturnType<typeof fakeUpdater>;
    fake = fakeUpdater({
      checkForUpdates: vi.fn(async () => {
        fake.emit("checking-for-update");
        if (vi.mocked(fake.updater.checkForUpdates).mock.calls.length === 1) {
          fake.emit("update-not-available");
        } else {
          fake.emit("error", new Error("getaddrinfo ENOTFOUND github.com"));
        }
      }),
    });
    const controller = new DesktopUpdateController(packaged, async () => fake.updater, {
      now: () => now,
      iso: () => NOW,
    });

    await controller.check(true);
    now += MIN_CHECK_INTERVAL_MS;
    await controller.check(false);

    expect(controller.state()).toMatchObject({ phase: "idle", message: null });
  });

  it.each(["event", "rejection"] as const)(
    "keeps background offline failures silent after a throttled manual check (%s)",
    async (failureMode) => {
      let now = 1_000;
      let fake: ReturnType<typeof fakeUpdater>;
      fake = fakeUpdater({
        checkForUpdates: vi.fn(async () => {
          fake.emit("checking-for-update");
          if (vi.mocked(fake.updater.checkForUpdates).mock.calls.length === 1) {
            fake.emit("update-not-available");
            return;
          }
          const error = new Error("net::ERR_INTERNET_DISCONNECTED");
          if (failureMode === "rejection") throw error;
          fake.emit("error", error);
        }),
      });
      const controller = new DesktopUpdateController(packaged, async () => fake.updater, {
        now: () => now,
        iso: () => NOW,
      });

      await controller.check(false);
      const previous = controller.state();
      expect(await controller.check(true)).toBe(previous);
      expect(fake.updater.checkForUpdates).toHaveBeenCalledTimes(1);

      now += MIN_CHECK_INTERVAL_MS;
      await controller.check(false);

      expect(fake.updater.checkForUpdates).toHaveBeenCalledTimes(2);
      expect(controller.state()).toMatchObject({ phase: "idle", message: null });
    },
  );

  it.each(["event", "rejection"] as const)(
    "reports the cached offline result without retrying during cooldown (%s)",
    async (failureMode) => {
      let now = 1_000;
      let fake: ReturnType<typeof fakeUpdater>;
      fake = fakeUpdater({
        checkForUpdates: vi.fn(async () => {
          fake.emit("checking-for-update");
          if (vi.mocked(fake.updater.checkForUpdates).mock.calls.length > 1) {
            fake.emit("update-not-available");
            return;
          }
          const error = new Error("net::ERR_INTERNET_DISCONNECTED");
          if (failureMode === "rejection") throw error;
          fake.emit("error", error);
        }),
      });
      const controller = new DesktopUpdateController(packaged, async () => fake.updater, {
        now: () => now,
        iso: () => NOW,
      });

      expect(await controller.check(false)).toMatchObject({ phase: "idle", message: null });
      expect(await controller.check(true)).toMatchObject({
        phase: "idle",
        message: "Could not reach the update server.",
        checkedAt: NOW,
      });
      expect(await controller.check(false)).toMatchObject({ phase: "idle", message: null });
      expect(fake.updater.checkForUpdates).toHaveBeenCalledTimes(1);

      now += MIN_CHECK_INTERVAL_MS;
      expect(await controller.check(true)).toMatchObject({ phase: "idle", message: null });
      const successful = controller.state();
      expect(await controller.check(true)).toBe(successful);
      expect(fake.updater.checkForUpdates).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    ["manual", true, "Could not reach the update server."],
    ["background", false, null],
  ] as const)(
    "handles a %s offline check only once when the updater both emits and rejects",
    async (_name, userInitiated, message) => {
      let now = 1_000;
      let attempts = 0;
      const error = new Error("net::ERR_INTERNET_DISCONNECTED");
      const fake = fakeUpdater({
        checkForUpdates: vi.fn(async () => {
          fake.emit("checking-for-update");
          if (attempts++ === 0) fake.emit("error", error);
          throw error;
        }),
      });
      const controller = new DesktopUpdateController(packaged, async () => fake.updater, {
        now: () => now,
        iso: () => NOW,
      });
      const changes: Array<[string, string | null]> = [];
      controller.subscribe((state) => changes.push([state.phase, state.message]));

      expect(await controller.check(userInitiated)).toMatchObject({
        phase: "idle",
        message,
        checkedAt: NOW,
      });
      expect(changes).toEqual([
        ["checking", null],
        ["idle", message],
      ]);

      // Even if the updater reuses the Error object, a later rejection is a different check.
      changes.length = 0;
      now += MIN_CHECK_INTERVAL_MS;
      expect(await controller.check(true)).toMatchObject({
        phase: "idle",
        message: "Could not reach the update server.",
      });
      expect(changes).toEqual([
        ["checking", null],
        ["idle", "Could not reach the update server."],
      ]);
      expect(fake.updater.checkForUpdates).toHaveBeenCalledTimes(2);
    },
  );

  it.each(["loading", "checking"] as const)(
    "reports offline failures when a manual check joins a background check during %s",
    async (joinDuring) => {
      const loading = deferred();
      const checking = deferred();
      let fake: ReturnType<typeof fakeUpdater>;
      fake = fakeUpdater({
        checkForUpdates: vi.fn(async () => {
          fake.emit("checking-for-update");
          await checking.promise;
          fake.emit("error", new Error("net::ERR_INTERNET_DISCONNECTED"));
        }),
      });
      const controller = new DesktopUpdateController(
        packaged,
        async () => {
          await loading.promise;
          return fake.updater;
        },
        clock,
      );

      const background = controller.check(false);
      if (joinDuring === "checking") {
        loading.resolve();
        await vi.waitFor(() => expect(fake.updater.checkForUpdates).toHaveBeenCalledTimes(1));
      }
      expect(controller.check(true)).toBe(background);
      loading.resolve();
      checking.resolve();
      await background;

      expect(fake.updater.checkForUpdates).toHaveBeenCalledTimes(1);
      expect(controller.state()).toMatchObject({
        phase: "idle",
        message: "Could not reach the update server.",
      });
    },
  );

  it("runs installation at most once", async () => {
    let fake: ReturnType<typeof fakeUpdater>;
    fake = fakeUpdater({
      checkForUpdates: vi.fn(async () => {
        fake.emit("checking-for-update");
        fake.emit("update-available", { version: "0.2.0" });
      }),
      downloadUpdate: vi.fn(async () => {
        fake.emit("update-downloaded", { version: "0.2.0" });
      }),
    });
    const controller = new DesktopUpdateController(packaged, async () => fake.updater, clock);
    await controller.check(false);
    await vi.waitFor(() => expect(controller.state().phase).toBe("ready"));

    await Promise.all([controller.install(), controller.install()]);
    expect(fake.updater.quitAndInstall).toHaveBeenCalledTimes(1);
  });

  it("retries installation after a synchronous failure without downloading again", async () => {
    let fake: ReturnType<typeof fakeUpdater>;
    fake = fakeUpdater({
      checkForUpdates: vi.fn(async () => {
        fake.emit("checking-for-update");
        fake.emit("update-available", { version: "0.2.0" });
      }),
      downloadUpdate: vi.fn(async () => {
        fake.emit("update-downloaded", { version: "0.2.0" });
      }),
      quitAndInstall: vi.fn(() => {
        throw new Error("quitAndInstall failed");
      }),
    });
    const controller = new DesktopUpdateController(packaged, async () => fake.updater, clock);
    await controller.check(false);
    await vi.waitFor(() => expect(controller.state().phase).toBe("ready"));

    const state = await controller.install();
    expect(state).toMatchObject({
      phase: "ready",
      message: "The update could not be completed. Try again later.",
    });
    expect(await controller.install()).toMatchObject({
      phase: "ready",
      message: "The update could not be completed. Try again later.",
    });
    vi.mocked(fake.updater.quitAndInstall).mockImplementation(() => undefined);
    expect(await controller.install()).toMatchObject({ phase: "ready", message: null });
    expect(fake.updater.quitAndInstall).toHaveBeenCalledTimes(3);
    expect(fake.updater.downloadUpdate).toHaveBeenCalledTimes(1);
  });

  it("reports asynchronous installation errors and permits retry", async () => {
    const onInstallFailure = vi.fn();
    let fake: ReturnType<typeof fakeUpdater>;
    fake = fakeUpdater({
      checkForUpdates: vi.fn(async () => {
        fake.emit("checking-for-update");
        fake.emit("update-available", { version: "0.2.0" });
      }),
      downloadUpdate: vi.fn(async () => {
        fake.emit("update-downloaded", { version: "0.2.0" });
      }),
    });
    const controller = new DesktopUpdateController(
      packaged,
      async () => fake.updater,
      clock,
      onInstallFailure,
    );
    await controller.check(false);
    await vi.waitFor(() => expect(controller.state().phase).toBe("ready"));

    expect(await controller.install()).toMatchObject({ phase: "ready", message: null });
    expect(fake.updater.quitAndInstall).toHaveBeenCalledTimes(1);

    fake.emit("error", new Error("installer failed after returning"));
    expect(controller.state()).toMatchObject({
      phase: "ready",
      availableVersion: "0.2.0",
      message: "The update could not be completed. Try again later.",
    });
    expect(onInstallFailure).toHaveBeenCalledTimes(1);

    expect(await controller.install()).toMatchObject({ phase: "ready", message: null });
    expect(fake.updater.quitAndInstall).toHaveBeenCalledTimes(2);
    expect(fake.updater.downloadUpdate).toHaveBeenCalledTimes(1);
  });

  it("ignores late updater errors while ready when install was never started", async () => {
    let fake: ReturnType<typeof fakeUpdater>;
    fake = fakeUpdater({
      checkForUpdates: vi.fn(async () => {
        fake.emit("checking-for-update");
        fake.emit("update-available", { version: "0.2.0" });
      }),
      downloadUpdate: vi.fn(async () => {
        fake.emit("update-downloaded", { version: "0.2.0" });
      }),
    });
    const controller = new DesktopUpdateController(packaged, async () => fake.updater, clock);
    await controller.check(false);
    await vi.waitFor(() => expect(controller.state().phase).toBe("ready"));
    const ready = controller.state();

    fake.emit("error", new Error("socket hang up"));
    expect(controller.state()).toEqual(ready);
    expect(await controller.install()).toMatchObject({ phase: "ready", message: null });
    expect(fake.updater.quitAndInstall).toHaveBeenCalledTimes(1);
  });

  it("lets a manual check escape a prior empty-feed freeze", async () => {
    let fake: ReturnType<typeof fakeUpdater>;
    fake = fakeUpdater({
      checkForUpdates: vi.fn(async () => {
        fake.emit("checking-for-update");
        if (vi.mocked(fake.updater.checkForUpdates).mock.calls.length === 1) {
          fake.emit("error", new Error("HttpError: 404 Not Found"));
        } else {
          fake.emit("update-not-available");
        }
      }),
    });
    const controller = new DesktopUpdateController(packaged, async () => fake.updater, clock);

    await controller.check(false);
    expect(controller.state().phase).toBe("unsupported");

    await controller.check(true);
    expect(fake.updater.checkForUpdates).toHaveBeenCalledTimes(2);
    expect(controller.state()).toMatchObject({ phase: "idle", message: null });
  });

  describe("with a download verifier", () => {
    const downloaded = { version: "0.2.0", downloadedFile: "/cache/DesignPod-0.2.0.AppImage" };

    function verifiedUpdater() {
      let fake: ReturnType<typeof fakeUpdater>;
      fake = fakeUpdater({
        checkForUpdates: vi.fn(async () => {
          fake.emit("checking-for-update");
          fake.emit("update-available", { version: "0.2.0" });
        }),
        downloadUpdate: vi.fn(async () => {
          fake.emit("update-downloaded", downloaded);
        }),
      });
      return fake;
    }

    it("offers the update only after the verifier passes it", async () => {
      const fake = verifiedUpdater();
      let pass!: Deferred;
      const verify = vi.fn(() => {
        pass = deferred();
        return pass.promise;
      });
      const controller = new DesktopUpdateController(
        packaged,
        async () => fake.updater,
        clock,
        undefined,
        verify,
      );
      await controller.check(false);
      const downloading = controller.download();
      await vi.waitFor(() => expect(verify).toHaveBeenCalledWith(downloaded));
      expect(fake.updater.autoInstallOnAppQuit).toBe(false);
      expect(controller.state().phase).toBe("downloading");
      expect(await controller.install()).toMatchObject({ phase: "downloading" });
      controller.installOnQuit();
      expect(fake.updater.quitAndInstall).not.toHaveBeenCalled();

      pass.resolve();
      expect(await downloading).toMatchObject({ phase: "ready", availableVersion: "0.2.0" });
      controller.installOnQuit();
      controller.installOnQuit();
      expect(fake.updater.quitAndInstall).toHaveBeenCalledTimes(1);
      expect(fake.updater.quitAndInstall).toHaveBeenCalledWith(true, false);
    });

    it("never installs an update the verifier rejects", async () => {
      const fake = verifiedUpdater();
      const verify = vi.fn(async () => {
        throw new Error("Linux update signature is invalid.");
      });
      const controller = new DesktopUpdateController(
        packaged,
        async () => fake.updater,
        clock,
        undefined,
        verify,
      );
      await controller.check(false);
      await vi.waitFor(() => expect(controller.state().phase).toBe("error"));
      expect(controller.state().message).toBe(
        classifyUpdaterFailure(new Error("signature")).message,
      );
      expect(await controller.install()).toMatchObject({ phase: "error" });
      controller.installOnQuit();
      expect(fake.updater.autoInstallOnAppQuit).toBe(false);
      expect(fake.updater.quitAndInstall).not.toHaveBeenCalled();
    });

    it("stays quiet when the signature server cannot be reached", async () => {
      const fake = verifiedUpdater();
      const verify = vi.fn(async () => {
        throw new SignatureUnreachableError();
      });
      const controller = new DesktopUpdateController(
        packaged,
        async () => fake.updater,
        clock,
        undefined,
        verify,
      );
      vi.mocked(reportDesktopError).mockClear();

      await controller.check(false);
      await vi.waitFor(() => expect(controller.state().phase).toBe("idle"));

      expect(controller.state().message).toBeNull();
      expect(reportDesktopError).not.toHaveBeenCalled();
    });

    it("ignores an earlier verification that finishes after a later download", async () => {
      const fake = verifiedUpdater();
      const pending: { resolve: () => void; reject: (error: Error) => void }[] = [];
      const verify = vi.fn(
        () => new Promise<void>((resolve, reject) => pending.push({ resolve, reject })),
      );
      vi.mocked(fake.updater.downloadUpdate).mockImplementation(async () => {
        fake.emit("update-downloaded", downloaded);
        fake.emit("update-downloaded", downloaded);
      });
      const controller = new DesktopUpdateController(
        packaged,
        async () => fake.updater,
        clock,
        undefined,
        verify,
      );
      await controller.check(false);
      await vi.waitFor(() => expect(pending).toHaveLength(2));
      pending[1]!.reject(new Error("Linux update signature is invalid."));
      await vi.waitFor(() => expect(controller.state().phase).toBe("error"));
      pending[0]!.resolve();
      await Promise.resolve();
      expect(controller.state().phase).toBe("error");
      controller.installOnQuit();
      expect(fake.updater.quitAndInstall).not.toHaveBeenCalled();
    });

    it("stays failed when the updater errors while a verification is pending", async () => {
      const fake = verifiedUpdater();
      let pass!: Deferred;
      const verify = vi.fn(() => {
        pass = deferred();
        return pass.promise;
      });
      const controller = new DesktopUpdateController(
        packaged,
        async () => fake.updater,
        clock,
        undefined,
        verify,
      );
      await controller.check(false);
      await vi.waitFor(() => expect(verify).toHaveBeenCalled());
      fake.emit("error", new Error("download failed"));
      pass.resolve();
      await Promise.resolve();
      expect(controller.state().phase).toBe("error");
      controller.installOnQuit();
      expect(fake.updater.quitAndInstall).not.toHaveBeenCalled();
    });

    it("rejects a download the updater reports without a file", async () => {
      const fake = verifiedUpdater();
      vi.mocked(fake.updater.downloadUpdate).mockImplementation(async () => {
        fake.emit("update-downloaded", { version: "0.2.0" });
      });
      const verify = vi.fn(async () => undefined);
      const controller = new DesktopUpdateController(
        packaged,
        async () => fake.updater,
        clock,
        undefined,
        verify,
      );
      await controller.check(false);
      await vi.waitFor(() => expect(controller.state().phase).toBe("error"));
      expect(verify).not.toHaveBeenCalled();
    });

    it("leaves install-on-quit to the updater when nothing needs verifying", async () => {
      const fake = verifiedUpdater();
      const controller = new DesktopUpdateController(packaged, async () => fake.updater, clock);
      await controller.check(false);
      await vi.waitFor(() => expect(controller.state().phase).toBe("ready"));
      expect(fake.updater.autoInstallOnAppQuit).toBe(true);
      controller.installOnQuit();
      expect(fake.updater.quitAndInstall).not.toHaveBeenCalled();
    });
  });

  describe("when the app reads its installed version", () => {
    function readyUpdater() {
      let fake: ReturnType<typeof fakeUpdater>;
      fake = fakeUpdater({
        checkForUpdates: vi.fn(async () => {
          fake.emit("checking-for-update");
          fake.emit("update-available", { version: "0.2.0" });
        }),
        downloadUpdate: vi.fn(async () => {
          fake.emit("update-downloaded", { version: "0.2.0" });
        }),
      });
      return fake;
    }

    async function readyController(installed: string | null) {
      const fake = readyUpdater();
      const env = { ...packaged, installedVersion: () => installed };
      const controller = new DesktopUpdateController(env, async () => fake.updater, clock);
      await controller.check(false);
      await vi.waitFor(() => expect(controller.state().phase).toBe("ready"));
      return { fake, controller };
    }

    it("stages the update itself before quitting, without relaunching", async () => {
      const { fake, controller } = await readyController("0.1.0");
      expect(fake.updater.autoInstallOnAppQuit).toBe(false);
      expect(controller.installBeforeQuit()).toBeInstanceOf(Promise);
      expect(controller.installBeforeQuit()).toBeNull();
      expect(fake.updater.autoRunAppAfterInstall).toBe(false);
      expect(fake.updater.quitAndInstall).toHaveBeenCalledTimes(1);
    });

    it("skips a download once another install replaced the app on disk", async () => {
      const { fake, controller } = await readyController("0.3.0");
      expect(controller.installedElsewhere()).toBe(true);
      expect(controller.installBeforeQuit()).toBeNull();
      expect(fake.updater.quitAndInstall).not.toHaveBeenCalled();
    });

    it("skips a download while the app on disk is being replaced", async () => {
      const { fake, controller } = await readyController(null);
      expect(controller.installBeforeQuit()).toBeNull();
      expect(fake.updater.quitAndInstall).not.toHaveBeenCalled();
    });

    it("lets the app quit when staging fails", async () => {
      const { fake, controller } = await readyController("0.1.0");
      const installing = controller.installBeforeQuit();
      fake.emit("error", new Error("Squirrel could not stage the update"));
      await expect(installing).resolves.toBeUndefined();
      expect(controller.installBeforeQuit()).toBeNull();
    });

    it("lets the app quit when staging never finishes", async () => {
      const { controller } = await readyController("0.1.0");
      vi.useFakeTimers();
      try {
        const installing = controller.installBeforeQuit();
        vi.advanceTimersByTime(INSTALL_BEFORE_QUIT_TIMEOUT_MS);
        await expect(installing).resolves.toBeUndefined();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("resumable stager and focus/resume checks", () => {
    it("only runs checkIfStale when idle or errored and past the 15-minute cooldown", async () => {
      let now = 1_000;
      let fake: ReturnType<typeof fakeUpdater>;
      fake = fakeUpdater({
        checkForUpdates: vi.fn(async () => {
          fake.emit("checking-for-update");
          fake.emit("update-not-available");
        }),
      });
      const controller = new DesktopUpdateController(packaged, async () => fake.updater, {
        now: () => now,
        iso: () => NOW,
      });

      expect(BACKGROUND_CHECK_INTERVAL_MS).toBe(30 * 60_000);
      expect(FOCUS_CHECK_COOLDOWN_MS).toBe(15 * 60_000);

      // Initial stale check runs immediately because lastCheck is 0.
      await controller.checkIfStale();
      expect(fake.updater.checkForUpdates).toHaveBeenCalledTimes(1);

      // Focus before cooldown elapses does not re-check.
      now += FOCUS_CHECK_COOLDOWN_MS - 1;
      await controller.checkIfStale();
      expect(fake.updater.checkForUpdates).toHaveBeenCalledTimes(1);

      // Focus after cooldown triggers background check.
      now += 1;
      await controller.checkIfStale();
      expect(fake.updater.checkForUpdates).toHaveBeenCalledTimes(2);
    });

    it("falls back seamlessly to resumable staging when blockmap diff hits a transient failure", async () => {
      let fake: ReturnType<typeof fakeUpdater>;
      const downloadAttempts: number[] = [];
      fake = fakeUpdater({
        checkForUpdates: vi.fn(async () => {
          fake.emit("checking-for-update");
          fake.emit("update-available", { version: "0.2.0" });
        }),
        downloadUpdate: vi.fn(async () => {
          downloadAttempts.push(downloadAttempts.length + 1);
          if (downloadAttempts.length === 1) {
            const offlineErr = new Error("net::ERR_CONNECTION_RESET");
            fake.emit("error", offlineErr);
            throw offlineErr;
          }
          fake.emit("update-downloaded", { version: "0.2.0" });
        }),
      });

      const stageDownload = vi
        .fn()
        .mockResolvedValueOnce("use-updater" as const)
        .mockImplementationOnce(async (_payload, onProgress) => {
          onProgress(55);
          onProgress(100);
          return "staged" as const;
        });

      const phases: string[] = [];
      const controller = new DesktopUpdateController(
        packaged,
        async () => fake.updater,
        clock,
        undefined,
        undefined,
        stageDownload,
      );
      controller.subscribe((state) => phases.push(`${state.phase}:${state.percent ?? "-"}`));

      await controller.check(false);
      await vi.waitFor(() => expect(controller.state().phase).toBe("ready"));

      expect(stageDownload).toHaveBeenNthCalledWith(1, { version: "0.2.0" }, expect.any(Function));
      expect(stageDownload).toHaveBeenNthCalledWith(2, { version: "0.2.0" }, expect.any(Function), {
        forceResumable: true,
      });
      expect(fake.updater.downloadUpdate).toHaveBeenCalledTimes(2);
      expect(phases).toContain("downloading:55");
      expect(phases.some((p) => p.startsWith("error:") || p.startsWith("idle:"))).toBe(false);
      expect(phases[phases.length - 1]).toBe("ready:100");
    });

    it("supports silent hot updates: check -> downloadAndStage -> apply -> resets to new currentVersion", async () => {
      const fake = fakeUpdater();
      let activeVersion = "0.16.1";
      const hotManifest = {
        version: "0.16.2",
        minShellVersion: "0.16.1",
        depsHash: "a".repeat(64),
        url: "https://assets.bezier.top/releases/desktop/hot-update-0.16.2.tar.gz",
        sha512: "sha512-value",
        size: 1024,
        releaseDate: "2026-12-15T00:00:00.000Z",
        signature: "sig",
      };
      const hotUpdater = {
        effectiveVersion: () => activeVersion,
        check: vi.fn(async () => ({
          kind: "hot" as const,
          version: "0.16.2",
          manifest: hotManifest,
        })),
        downloadAndStage: vi.fn(async (_manifest, onProgress: (p: number) => void) => {
          onProgress(42);
          onProgress(100);
        }),
        apply: vi.fn(async (ver: string) => {
          activeVersion = ver;
          return {
            version: ver,
            serverDir: "/tmp/hot/0.16.2",
            webDir: "/tmp/hot/0.16.2/web",
            isHot: true,
          };
        }),
      };

      const controller = new DesktopUpdateController(
        packaged,
        async () => fake.updater,
        clock,
        undefined,
        undefined,
        undefined,
        hotUpdater,
      );

      expect(controller.state().currentVersion).toBe("0.16.1");
      await controller.check(false);
      await vi.waitFor(() => expect(controller.state().phase).toBe("ready"));
      expect(fake.updater.checkForUpdates).not.toHaveBeenCalled();

      // Quitting normally while a hot update is staged must NOT trigger Squirrel installBeforeQuit.
      expect(controller.installBeforeQuit()).toBeNull();

      await controller.install();
      expect(hotUpdater.apply).toHaveBeenCalledWith("0.16.2");
      expect(controller.state()).toMatchObject({
        phase: "idle",
        currentVersion: "0.16.2",
        availableVersion: null,
        percent: null,
      });
    });

    it("falls through to shell updater when hotUpdater returns shell-required", async () => {
      let fake: ReturnType<typeof fakeUpdater>;
      fake = fakeUpdater({
        checkForUpdates: vi.fn(async () => {
          fake.emit("checking-for-update");
          fake.emit("update-available", { version: "0.17.0" });
        }),
        downloadUpdate: vi.fn(async () => {
          fake.emit("update-downloaded", { version: "0.17.0" });
        }),
      });
      const hotUpdater = {
        effectiveVersion: () => "0.16.1",
        check: vi.fn(async () => ({ kind: "shell-required" as const })),
        downloadAndStage: vi.fn(),
        apply: vi.fn(),
      };

      const controller = new DesktopUpdateController(
        { ...packaged, prestageInBackground: true, installedVersion: () => "0.1.0" },
        async () => fake.updater,
        clock,
        undefined,
        undefined,
        undefined,
        hotUpdater,
      );

      await controller.check(false);
      await vi.waitFor(() => expect(controller.state().phase).toBe("ready"));
      expect(hotUpdater.downloadAndStage).not.toHaveBeenCalled();
      expect(fake.updater.checkForUpdates).toHaveBeenCalledTimes(1);
      expect(fake.updater.autoInstallOnAppQuit).toBe(true);
      expect(controller.state().availableVersion).toBe("0.17.0");
    });

    it("ignores shell updates at or below the active hot-update version and installs newer ones", async () => {
      for (const offeredVersion of ["0.16.18", "0.16.20"]) {
        let fake: ReturnType<typeof fakeUpdater>;
        fake = fakeUpdater({
          checkForUpdates: vi.fn(async () => {
            fake.emit("checking-for-update");
            fake.emit("update-available", { version: offeredVersion });
          }),
        });
        const hotUpdater = {
          effectiveVersion: () => "0.16.20",
          check: vi.fn(async () => ({ kind: "shell-required" as const })),
          downloadAndStage: vi.fn(),
          apply: vi.fn(),
        };
        const controller = new DesktopUpdateController(
          { packaged: true, version: "0.16.14" },
          async () => fake.updater,
          clock,
          undefined,
          undefined,
          undefined,
          hotUpdater,
        );

        await controller.check(false);
        expect(controller.state()).toMatchObject({
          phase: "idle",
          currentVersion: "0.16.20",
          availableVersion: null,
        });
        expect(fake.updater.downloadUpdate).not.toHaveBeenCalled();
      }

      let fakeNewer: ReturnType<typeof fakeUpdater>;
      fakeNewer = fakeUpdater({
        checkForUpdates: vi.fn(async () => {
          fakeNewer.emit("checking-for-update");
          fakeNewer.emit("update-available", { version: "0.16.23" });
        }),
        downloadUpdate: vi.fn(async () => {
          fakeNewer.emit("update-downloaded", { version: "0.16.23" });
        }),
      });
      const hotUpdater = {
        effectiveVersion: () => "0.16.20",
        check: vi.fn(async () => ({ kind: "shell-required" as const })),
        downloadAndStage: vi.fn(),
        apply: vi.fn(),
      };
      const controller = new DesktopUpdateController(
        { packaged: true, version: "0.16.14" },
        async () => fakeNewer.updater,
        clock,
        undefined,
        undefined,
        undefined,
        hotUpdater,
      );

      await controller.check(false);
      await vi.waitFor(() => expect(controller.state().phase).toBe("ready"));
      expect(fakeNewer.updater.downloadUpdate).toHaveBeenCalledTimes(1);
      expect(controller.state().availableVersion).toBe("0.16.23");
    });

    it("falls back to resumable staging when blockmap diff fails with a checksum mismatch and logs raw errors", async () => {
      let fake: ReturnType<typeof fakeUpdater>;
      const downloadAttempts: number[] = [];
      fake = fakeUpdater({
        checkForUpdates: vi.fn(async () => {
          fake.emit("checking-for-update");
          fake.emit("update-available", { version: "0.2.0" });
        }),
        downloadUpdate: vi.fn(async () => {
          downloadAttempts.push(downloadAttempts.length + 1);
          if (downloadAttempts.length === 1) {
            const diffErr = Object.assign(new Error("sha512 checksum mismatch"), {
              code: "ERR_CHECKSUM_MISMATCH",
            });
            fake.emit("error", diffErr);
            throw diffErr;
          }
          fake.emit("update-downloaded", { version: "0.2.0" });
        }),
      });
      const stageDownload = vi
        .fn()
        .mockResolvedValueOnce("use-updater" as const)
        .mockImplementationOnce(async (_payload, onProgress) => {
          onProgress(100);
          return "staged" as const;
        });

      const logged: Array<{ kind: string; error: unknown }> = [];
      const controller = new DesktopUpdateController(
        packaged,
        async () => fake.updater,
        clock,
        undefined,
        undefined,
        stageDownload,
        undefined,
        (entry) => logged.push({ kind: entry.kind, error: entry.error }),
      );

      await controller.check(false);
      await vi.waitFor(() => expect(controller.state().phase).toBe("ready"));
      expect(stageDownload).toHaveBeenNthCalledWith(2, { version: "0.2.0" }, expect.any(Function), {
        forceResumable: true,
      });

      // A hard failure triggers onFailureLog with the raw error and allows immediate manual retry.
      const fatalError = new Error("unexpected updater crash");
      vi.mocked(fake.updater.checkForUpdates).mockImplementationOnce(async () => {
        fake.emit("checking-for-update");
        fake.emit("error", fatalError);
      });
      const failingController = new DesktopUpdateController(
        packaged,
        async () => fake.updater,
        clock,
        undefined,
        undefined,
        undefined,
        undefined,
        (entry) => logged.push({ kind: entry.kind, error: entry.error }),
      );
      await failingController.check(true);
      expect(failingController.state().phase).toBe("error");
      expect(logged).toEqual([{ kind: "other", error: fatalError }]);

      vi.mocked(fake.updater.checkForUpdates).mockImplementationOnce(async () => {
        fake.emit("checking-for-update");
        fake.emit("update-not-available");
      });
      await failingController.check(true);
      expect(failingController.state().phase).toBe("idle");
    });
  });
});
