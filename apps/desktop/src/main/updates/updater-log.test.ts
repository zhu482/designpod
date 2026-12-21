import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createUpdaterErrorLogger } from "./updater-log.js";

describe("createUpdaterErrorLogger", () => {
  const dirs: string[] = [];

  afterEach(() => {
    while (dirs.length > 0) {
      const dir = dirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeLogPath(): string {
    const dir = mkdtempSync(path.join(tmpdir(), "designpod-updater-log-"));
    dirs.push(dir);
    return path.join(dir, "nested", "updater.log");
  }

  it("creates parent directories and writes a compact single-line failure record", () => {
    const logPath = makeLogPath();
    const logger = createUpdaterErrorLogger(logPath, () => "0.16.23", {
      now: () => "2026-12-21T02:40:00.000Z",
    });

    const error = Object.assign(new Error("Request failed\nwith details"), {
      code: "ERR_BAD_GATEWAY",
      statusCode: 502,
    });
    logger({
      kind: "offline",
      phase: "downloading",
      error,
      userInitiated: true,
      installFailed: false,
    });

    expect(existsSync(logPath)).toBe(true);
    const lines = readFileSync(logPath, "utf8").trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("2026-12-21T02:40:00.000Z");
    expect(lines[0]).toContain(
      "[kind=offline phase=downloading user=true install=false version=0.16.23]",
    );
    expect(lines[0]).toContain(
      "Error(code=ERR_BAD_GATEWAY status=502): Request failed with details",
    );
  });

  it("rotates the log file once it exceeds maxBytes", () => {
    const logPath = makeLogPath();
    let tick = 0;
    const logger = createUpdaterErrorLogger(logPath, () => "0.16.23", {
      maxBytes: 120,
      now: () => `2026-12-21T02:40:0${tick++}.000Z`,
    });

    logger({
      kind: "other",
      phase: "downloading",
      error: new Error("first failure that exceeds the small rotation threshold"),
      userInitiated: false,
      installFailed: false,
    });
    logger({
      kind: "other",
      phase: "checking",
      error: new Error("second failure after rotation"),
      userInitiated: true,
      installFailed: false,
    });

    expect(existsSync(`${logPath}.1`)).toBe(true);
    expect(readFileSync(`${logPath}.1`, "utf8")).toContain("first failure");
    expect(readFileSync(logPath, "utf8")).toContain("second failure");
  });
});
