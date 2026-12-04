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
});
