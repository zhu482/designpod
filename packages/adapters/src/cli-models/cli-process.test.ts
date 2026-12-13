import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, expect, it } from "vitest";
import { cliEnv } from "./cli-process.js";

describe("cliEnv PATH precedence", () => {
  it("places user-local bin directories before /usr/local/bin while preserving custom prepended paths", () => {
    const customBin = "/tmp/fake-claude-bin";
    const env = cliEnv({
      HOME: "/Users/tester",
      PATH: [customBin, "/usr/local/bin", "/usr/bin", "/bin"].join(delimiter),
    });
    expect(env.PATH).toBeDefined();
    const parts = (env.PATH ?? "").split(delimiter);
    expect(parts[0]).toBe(customBin);
    expect(parts.indexOf(join("/Users/tester", ".local", "bin"))).toBeGreaterThan(0);
    expect(parts.indexOf(join("/Users/tester", ".local", "bin"))).toBeLessThan(
      parts.indexOf("/usr/local/bin"),
    );
    expect(parts.indexOf(join("/Users/tester", ".local", "bin"))).toBeLessThan(
      parts.indexOf("/usr/bin"),
    );
  });

  it("passes ALL_PROXY and all_proxy through to CLI subprocesses while filtering unrelated secrets", () => {
    const env = cliEnv({
      HOME: "/Users/tester",
      ALL_PROXY: "socks5://127.0.0.1:7890",
      all_proxy: "socks5://127.0.0.1:7890",
      UNRELATED_SECRET: "should-not-leak",
    });
    expect(env.ALL_PROXY).toBe("socks5://127.0.0.1:7890");
    expect(env.all_proxy).toBe("socks5://127.0.0.1:7890");
    expect(env.UNRELATED_SECRET).toBeUndefined();
    expect(env.NO_PROXY).toBe("127.0.0.1,localhost,::1");
    expect(env.no_proxy).toBe("127.0.0.1,localhost,::1");
  });

  it("preserves existing NO_PROXY entries, strips IPv6 CIDR entries, and deduplicates loopback hosts case-insensitively", () => {
    const env = cliEnv({
      HOME: "/Users/tester",
      NO_PROXY: ".internal.local, LOCALHOST, 10.0.0.0/8, fe80::/10, fc00::/7",
      no_proxy: "127.0.0.1,.corp.local,::1/128",
    });
    expect(env.NO_PROXY).toBe(".internal.local,LOCALHOST,10.0.0.0/8,127.0.0.1,.corp.local,::1");
    expect(env.no_proxy).toBe(".internal.local,LOCALHOST,10.0.0.0/8,127.0.0.1,.corp.local,::1");
  });

  it("discovers existing nvm and volta bin directories under HOME before system PATH entries", () => {
    const fakeHome = mkdtempSync(join(tmpdir(), "odb-cli-env-"));
    try {
      const voltaBin = join(fakeHome, ".volta", "bin");
      const nvmBin = join(fakeHome, ".nvm", "versions", "node", "v22.14.0", "bin");
      mkdirSync(voltaBin, { recursive: true });
      mkdirSync(nvmBin, { recursive: true });

      const env = cliEnv({
        HOME: fakeHome,
        PATH: ["/usr/bin", "/bin"].join(delimiter),
      });
      const parts = (env.PATH ?? "").split(delimiter);
      expect(parts).toContain(voltaBin);
      expect(parts).toContain(nvmBin);
      expect(parts.indexOf(voltaBin)).toBeLessThan(parts.indexOf("/usr/bin"));
      expect(parts.indexOf(nvmBin)).toBeLessThan(parts.indexOf("/usr/bin"));
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });
});
