import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { discoverVersionManagerBinDirs } from "./cli-path.js";

const tempDirs: string[] = [];

function makeTempHome(): string {
  const dir = mkdtempSync(join(tmpdir(), "odb-cli-path-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("discoverVersionManagerBinDirs", () => {
  it("returns empty array when home has no version-manager directories", () => {
    const home = makeTempHome();
    expect(discoverVersionManagerBinDirs(home, "darwin")).toEqual([]);
    expect(discoverVersionManagerBinDirs("/nonexistent-home-for-odb-test", "darwin")).toEqual([]);
  });

  it("discovers existing volta, bun, mise, pnpm, and nvm bin dirs with default nvm alias first", () => {
    const home = makeTempHome();
    mkdirSync(join(home, ".volta", "bin"), { recursive: true });
    mkdirSync(join(home, ".bun", "bin"), { recursive: true });
    mkdirSync(join(home, ".local", "share", "mise", "shims"), { recursive: true });
    mkdirSync(join(home, "Library", "pnpm"), { recursive: true });
    mkdirSync(join(home, ".nvm", "versions", "node", "v20.19.0", "bin"), { recursive: true });
    mkdirSync(join(home, ".nvm", "versions", "node", "v24.1.0", "bin"), { recursive: true });
    mkdirSync(join(home, ".nvm", "versions", "node", "v22.14.0", "bin"), { recursive: true });
    mkdirSync(join(home, ".nvm", "alias"), { recursive: true });
    writeFileSync(join(home, ".nvm", "alias", "default"), "22\n", "utf8");

    const discovered = discoverVersionManagerBinDirs(home, "darwin");
    expect(discovered).toEqual([
      join(home, ".volta", "bin"),
      join(home, ".local", "share", "mise", "shims"),
      join(home, ".bun", "bin"),
      join(home, "Library", "pnpm"),
      join(home, ".nvm", "versions", "node", "v22.14.0", "bin"),
      join(home, ".nvm", "versions", "node", "v24.1.0", "bin"),
      join(home, ".nvm", "versions", "node", "v20.19.0", "bin"),
    ]);
  });

  it("returns empty array on win32", () => {
    const home = makeTempHome();
    mkdirSync(join(home, ".volta", "bin"), { recursive: true });
    expect(discoverVersionManagerBinDirs(home, "win32")).toEqual([]);
  });
});
