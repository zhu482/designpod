import type * as ChildProcess from "node:child_process";
import { expect, it, vi } from "vitest";
import { extractWebViaAgentBrowser } from "./preprocessors.js";

const run = vi.hoisted(() => vi.fn().mockResolvedValue({ stdout: "{}", stderr: "" }));
vi.mock("node:child_process", async (importOriginal) => {
  const { promisify } = await import("node:util");
  return {
    ...(await importOriginal<typeof ChildProcess>()),
    execFile: Object.assign(() => undefined, { [promisify.custom]: run }),
  };
});

it("uses the configured browser for the entire design extraction session", async () => {
  const binary = "/example/browser tools/agent-browser";
  vi.stubEnv("AGENT_BROWSER_BIN", binary);
  try {
    await extractWebViaAgentBrowser("https://example.test/");
    expect(new Set(run.mock.calls.map(([file]) => file))).toEqual(new Set([binary]));
  } finally {
    vi.unstubAllEnvs();
  }
});
