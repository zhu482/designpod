import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { agentCli, allAgentClis } from "./agent-clis.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("agent-clis native system prompt & tool allowlists", () => {
  it("launches grok-cli with --agent-profile carrying Loom instructions, GROK_SUBAGENTS=0, and web/X allowlist", async () => {
    const grok = agentCli("grok-cli");
    expect(grok).toBeDefined();
    expect(grok?.injectInstructionsInPrompt).toBe(false);
    expect(grok?.instructionsBakedAtLaunch).toBe(true);
    expect(grok?.allowOwnTools).toBeUndefined();
    expect(grok?.abortOnOwnTool).toBe(false);
    expect(grok?.allowedOwnTools).toEqual(
      expect.arrayContaining(["web_search", "web_fetch", "x_keyword_search", "x_semantic_search"]),
    );

    const files = makeTempDir("odb-grok-profile-");
    const launched = await grok!.launch({
      files,
      instructions: "You are Chief inside Loom.",
      toolServer: "odb",
      env: { PATH: "/usr/bin" },
      thinkingLevel: "high",
    });

    expect(launched.args).not.toContain("--always-approve");
    expect(launched.args).toContain("--reasoning-effort");
    expect(launched.args).toContain("high");
    const profileIdx = launched.args.indexOf("--agent-profile");
    expect(profileIdx).toBeGreaterThan(0);
    const profilePath = launched.args[profileIdx + 1]!;
    const profileBody = readFileSync(profilePath, "utf8");
    expect(profileBody).toContain("name: loom-bot");
    expect(profileBody).toContain("disallowedTools:");
    expect(profileBody).toContain("  - write");
    expect(profileBody).toContain("  - search_replace");
    expect(profileBody).toContain("  - run_terminal_cmd");
    expect(profileBody).toContain("You are Chief inside Loom.");
    expect(launched.env.GROK_SUBAGENTS).toBe("0");
    expect(launched.env.GROK_WRITE_FILE).toBe("0");
    expect(launched.env.GROK_ASK_USER_QUESTION).toBe("0");
    expect(launched.env.GROK_LSP_TOOLS).toBe("0");
  });

  it("launches kimi-cli with --agent-file override:true, disallowedTools, and Loom instructions", async () => {
    const kimi = agentCli("kimi-cli");
    expect(kimi).toBeDefined();
    expect(kimi?.injectInstructionsInPrompt).toBe(false);
    expect(kimi?.instructionsBakedAtLaunch).toBe(true);
    expect(kimi?.allowOwnTools).toBeUndefined();
    expect(kimi?.allowedOwnTools).toEqual(expect.arrayContaining(["web_search", "FetchURL"]));

    const files = makeTempDir("odb-kimi-agent-");
    const launched = await kimi!.launch({
      files,
      instructions: "You are Loom Kimi Bot.",
      toolServer: "odb",
      env: { PATH: "/usr/bin" },
    });

    expect(launched.args[0]).toBe("--agent-file");
    expect(launched.args[2]).toBe("acp");
    const agentFileBody = readFileSync(launched.args[1]!, "utf8");
    expect(agentFileBody).toContain("override: true");
    expect(agentFileBody).toContain("disallowedTools:");
    expect(agentFileBody).toContain("  - Shell");
    expect(agentFileBody).toContain("  - ReadFile");
    expect(agentFileBody).toContain("You are Loom Kimi Bot.");
  });

  it("keeps fallback prompt injection enabled for CLIs without native override (hermes, trae, devin)", () => {
    for (const id of ["hermes-cli", "trae-cli", "devin-cli"]) {
      const cli = agentCli(id);
      expect(cli?.injectInstructionsInPrompt).toBe(true);
      expect(cli?.instructionsBakedAtLaunch).toBeUndefined();
      expect(cli?.allowOwnTools).toBeUndefined();
      expect(cli?.allowedOwnTools?.length).toBeGreaterThan(0);
    }
  });

  it("does not statically disable acceptsImages on ACP CLIs (capabilities come from live handshake)", () => {
    for (const cli of allAgentClis()) {
      expect(cli.acceptsImages).toBe(true);
    }
  });
});
