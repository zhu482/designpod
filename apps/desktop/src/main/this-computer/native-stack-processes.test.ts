import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { Service } from "./native-stack-processes.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "odb-service-log-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Service runtime log rotation", () => {
  it("rotates active service log to .previous.log when output exceeds maxLogBytes", async () => {
    const root = makeTempDir();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const fakeChild = Object.assign(new EventEmitter(), {
      pid: 999999,
      stdout,
      stderr,
      exitCode: null as number | null,
      signalCode: null as NodeJS.Signals | null,
      kill: () => {
        fakeChild.exitCode = 0;
        fakeChild.emit("exit", 0, null);
        return true;
      },
    });

    const service = new Service(
      {
        name: "api",
        command: "node",
        args: [],
        cwd: root,
        env: {},
        stopSignal: "SIGTERM",
      },
      {
        spawn: () => fakeChild as never,
        logDir: root,
        runDir: root,
        maxLogBytes: 120,
        onCrash: () => false,
      },
    );

    service.start();
    stdout.write("first-chunk-".padEnd(90, "a") + "\n");
    stdout.write("second-chunk-".padEnd(90, "b") + "\n");
    await service.stop(100);

    const activeLog = path.join(root, "api.log");
    const previousLog = path.join(root, "api.previous.log");
    expect(readFileSync(previousLog, "utf8")).toContain("first-chunk-");
    expect(readFileSync(activeLog, "utf8")).toContain("second-chunk-");
    expect(statSync(activeLog).size).toBeLessThanOrEqual(120);
  });
});
