import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import type { CliSpawnedProcess } from "./cli-runtime-manager.js";
import {
  isNewerSemver,
  LoomCliRuntimeManager,
  parseGeminiSettingsDefaultModel,
  parseGrokModelsOutput,
  parseHermesModelsCache,
  parseKimiConfigTomlModels,
  parseOpenCodeModelsOutput,
} from "./cli-runtime-manager.js";
import type { LoomMediaSecretCipher } from "./media/config-store.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup race.
    }
  }
});

const testCipher: LoomMediaSecretCipher = {
  canPersist: () => true,
  encrypt: (value: string) => Buffer.from(`enc:${value}`, "utf8"),
  decrypt: (payload: Buffer) => {
    const text = payload.toString("utf8");
    if (!text.startsWith("enc:")) throw new Error("bad ciphertext");
    return text.slice(4);
  },
};

class FakeChildProcess extends EventEmitter implements CliSpawnedProcess {
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  killedSignals: Array<string | number | undefined> = [];

  kill(signal?: NodeJS.Signals | number): boolean {
    this.killedSignals.push(signal);
    this.emit("close", null, typeof signal === "string" ? signal : "SIGTERM");
    return true;
  }
}

describe("LoomCliRuntimeManager", () => {
  it("probes versions, detects npm updates via semver comparison, and masks sensitive env vars", async () => {
    const root = makeTempDir("loom-cli-mgr-");
    const homeDir = join(root, "home");
    mkdirSync(join(homeDir, ".codex"), { recursive: true });
    writeFileSync(join(homeDir, ".codex", "auth.json"), JSON.stringify({ access_token: "tok" }));

    const manager = new LoomCliRuntimeManager({
      configFilePath: join(root, "loom-cli-config.json"),
      cipher: testCipher,
      managementEnabled: true,
      deps: {
        homedir: () => homeDir,
        env: {},
        execFileImpl: async (file, args) => {
          if (file === "claude" && args[0] === "--version") {
            return { stdout: "1.0.10 (Claude Code)", stderr: "" };
          }
          if (file === "claude" && args[0] === "auth") {
            return { stdout: '{"loggedIn":true}', stderr: "" };
          }
          if (file === "codex" && args[0] === "--version") {
            return { stdout: "codex-cli 0.98.0", stderr: "" };
          }
          throw new Error(`ENOENT ${file}`);
        },
        fetchImpl: (async (url: string | URL) => {
          const decoded = decodeURIComponent(String(url));
          if (decoded.includes("@anthropic-ai/claude-code")) {
            return new Response(JSON.stringify({ version: "1.0.20" }), { status: 200 });
          }
          if (decoded.includes("@openai/codex")) {
            return new Response(JSON.stringify({ version: "0.98.0" }), { status: 200 });
          }
          return new Response(null, { status: 404 });
        }) as typeof fetch,
      },
    });

    expect(isNewerSemver("1.0.10", "1.0.20")).toBe(true);
    expect(isNewerSemver("0.98.0", "0.98.0")).toBe(false);

    const snapshot = await manager.listSnapshot({ checkUpdates: true });
    expect(snapshot.managementEnabled).toBe(true);
    const claude = snapshot.providers.find((p) => p.id === "claude-code");
    const codex = snapshot.providers.find((p) => p.id === "codex");
    const gemini = snapshot.providers.find((p) => p.id === "gemini-cli");

    expect(claude).toMatchObject({
      installed: true,
      version: "1.0.10",
      latestVersion: "1.0.20",
      updateAvailable: true,
      loggedIn: true,
    });
    expect(codex).toMatchObject({
      installed: true,
      version: "0.98.0",
      updateAvailable: false,
      loggedIn: true,
    });
    expect(gemini?.installed).toBe(false);

    // Reject blocked system env keys
    await expect(
      manager.saveConfig("claude-code", {
        envVars: [{ key: "LD_PRELOAD", value: "/tmp/evil.so" }],
      }),
    ).rejects.toThrow(/不允许覆写/);

    // Encrypt sensitive vars, never echo plaintext back, and preserve when value=null
    const saved = await manager.saveConfig("claude-code", {
      envVars: [
        { key: "ANTHROPIC_BASE_URL", value: "https://proxy.example.com" },
        { key: "ANTHROPIC_AUTH_TOKEN", value: "secret-abc-123" },
      ],
      advanced: { promptCacheTtl: "1h", compactWindowTokens: 120_000 },
    });
    expect(saved.envVars).toEqual([
      {
        key: "ANTHROPIC_BASE_URL",
        value: "https://proxy.example.com",
        sensitive: false,
        stored: true,
      },
      { key: "ANTHROPIC_AUTH_TOKEN", value: "", sensitive: true, stored: true },
    ]);
    expect(saved.advanced).toEqual({ promptCacheTtl: "1h", compactWindowTokens: 120_000 });

    const preserved = await manager.saveConfig("claude-code", {
      envVars: [{ key: "ANTHROPIC_AUTH_TOKEN", value: null, sensitive: true }],
    });
    expect(preserved.envVars).toEqual([
      { key: "ANTHROPIC_AUTH_TOKEN", value: "", sensitive: true, stored: true },
    ]);
    expect(manager.resolveEnvForProvider("claude-code")).toEqual({
      ANTHROPIC_AUTH_TOKEN: "secret-abc-123",
    });

    manager.dispose();
  });

  it("streams login output, parses verification URL + device code, and cancels active jobs", async () => {
    const root = makeTempDir("loom-cli-job-");
    const processes: Array<{ command: string; args: readonly string[]; child: FakeChildProcess }> =
      [];

    const manager = new LoomCliRuntimeManager({
      configFilePath: join(root, "loom-cli-config.json"),
      cipher: testCipher,
      managementEnabled: true,
      deps: {
        homedir: () => root,
        env: {},
        execFileImpl: async () => ({ stdout: "0.98.0", stderr: "" }),
        spawnImpl: (command, args) => {
          const child = new FakeChildProcess();
          processes.push({ command, args, child });
          return child;
        },
      },
    });

    const loginJob = await manager.startAction("codex", "login");
    expect(loginJob.status).toBe("running");
    expect(processes[0]?.command).toBe("codex");
    expect(processes[0]?.args).toEqual(["login"]);

    processes[0]!.child.stdout.write(
      "\u001b[32mOpen https://auth.openai.com/device and enter code ABCD-1234\u001b[0m\n",
    );
    await new Promise((r) => setTimeout(r, 15));

    const mid = manager.getJob(loginJob.jobId);
    expect(mid?.verificationUrl).toBe("https://auth.openai.com/device");
    expect(mid?.deviceCode).toBe("ABCD-1234");
    expect(mid?.logs[0]).not.toContain("\u001b[32m");

    processes[0]!.child.emit("close", 0, null);
    expect(manager.getJob(loginJob.jobId)?.status).toBe("succeeded");

    const installJob = await manager.startAction("claude-code", "install");
    expect(processes[1]?.command).toBe("npm");
    expect(processes[1]?.args).toEqual(["install", "-g", "@anthropic-ai/claude-code@latest"]);
    const cancelled = manager.cancelJob(installJob.jobId);
    expect(cancelled?.status).toBe("cancelled");
    expect(processes[1]?.child.killedSignals).toEqual(["SIGTERM"]);

    const disabledManager = new LoomCliRuntimeManager({
      configFilePath: join(root, "disabled.json"),
      cipher: testCipher,
      managementEnabled: false,
    });
    await expect(disabledManager.startAction("codex", "login")).rejects.toThrow(
      /LOOM_CLI_MANAGEMENT_ENABLED/,
    );
  });

  it("exposes all 13 CLIs and probes auth for cursor-agent, grok, kimi, hermes, and deepseek-cli", async () => {
    const root = makeTempDir("loom-cli-expanded-");
    const homeDir = join(root, "home");
    mkdirSync(join(homeDir, ".cursor"), { recursive: true });
    mkdirSync(join(homeDir, ".grok"), { recursive: true });
    mkdirSync(join(homeDir, ".kimi-code", "credentials"), { recursive: true });
    mkdirSync(join(homeDir, ".hermes"), { recursive: true });
    mkdirSync(join(homeDir, ".dsh"), { recursive: true });
    writeFileSync(join(homeDir, ".cursor", "cli-config.json"), JSON.stringify({ model: "auto" }));
    writeFileSync(join(homeDir, ".grok", "auth.json"), JSON.stringify({ token: "grok-tok" }));
    writeFileSync(
      join(homeDir, ".kimi-code", "credentials", "kimi-code.json"),
      JSON.stringify({ access_token: "kimi-tok" }),
    );
    writeFileSync(join(homeDir, ".hermes", ".env"), "XAI_API_KEY=demo\n");
    writeFileSync(join(homeDir, ".dsh", ".credentials.yaml"), "token: dsh-tok\n");

    const manager = new LoomCliRuntimeManager({
      configFilePath: join(root, "loom-cli-config.json"),
      cipher: testCipher,
      managementEnabled: true,
      deps: {
        homedir: () => homeDir,
        env: {},
        execFileImpl: async (file, args) => {
          if (args[0] === "--version") {
            if (file === "cursor-agent") return { stdout: "2026.08.04", stderr: "" };
            if (file === "grok") return { stdout: "grok 1.0.54", stderr: "" };
            if (file === "kimi") return { stdout: "2.0.2", stderr: "" };
            if (file === "hermes") return { stdout: "Hermes Agent v0.22.4", stderr: "" };
            if (file === "dsh") return { stdout: "0.2.0-rc.2", stderr: "" };
          }
          throw new Error(`ENOENT ${file}`);
        },
      },
    });

    const snapshot = await manager.listSnapshot();
    expect(snapshot.providers.map((p) => p.id)).toEqual([
      "claude-code",
      "codex",
      "cursor-agent",
      "grok",
      "gemini-cli",
      "opencode",
      "antigravity",
      "kimi",
      "hermes",
      "deepseek-cli",
      "devin",
      "pi",
      "trae-cli",
    ]);

    for (const id of ["cursor-agent", "grok", "kimi", "hermes", "deepseek-cli"] as const) {
      const entry = snapshot.providers.find((p) => p.id === id);
      expect(entry?.installed).toBe(true);
      expect(entry?.loggedIn).toBe(true);
    }

    expect(snapshot.providers.find((p) => p.id === "grok")?.category).toBe("both");
    expect(snapshot.providers.find((p) => p.id === "grok")?.enabled).toBe(true);
    expect((await manager.listActiveChatProviders()).map((p) => p.id)).toContain("grok");

    const disabledGrok = await manager.saveConfig("grok", { enabled: false });
    expect(disabledGrok.enabled).toBe(false);
    expect((await manager.listActiveChatProviders()).map((p) => p.id)).not.toContain("grok");

    const reenabledGrok = await manager.saveConfig("grok", { enabled: true });
    expect(reenabledGrok.enabled).toBe(true);
    expect((await manager.listActiveChatProviders()).map((p) => p.id)).toContain("grok");
    manager.dispose();
  });

  it("parses real CLI model configs, discovers kimi/hermes models, deduplicates concurrent probes, and persists disabled credentials", async () => {
    expect(
      parseKimiConfigTomlModels(`
default_model = "kimi-code/k3"
[models."kimi-code/kimi-for-coding"]
display_name = "K2.8 Preview"
capabilities = [ "thinking", "image_in" ]

[models."kimi-code/k3"]
display_name = "K3"
capabilities = [ "thinking", "image_in" ]
`),
    ).toEqual([
      { id: "kimi-code/k3", label: "K3", images: true },
      { id: "kimi-code/kimi-for-coding", label: "K2.8 Preview", images: true },
    ]);

    expect(
      parseGrokModelsOutput(`
Default model: grok-4.7

Available models:
  * grok-4.7 (default)
  - grok-4.7-build-fast
  - grok-4.6
`),
    ).toEqual([
      { id: "grok-4.7", label: "Grok 4.7", images: true },
      { id: "grok-4.7-build-fast", label: "Grok 4.7 Build Fast", images: true },
      { id: "grok-4.6", label: "Grok 4.6", images: true },
    ]);

    expect(
      parseHermesModelsCache(
        JSON.stringify({
          anthropic: { models: ["claude-sonnet-4-6", "text-embedding-3"] },
          gemini: { models: ["gemini-2.5-pro", "gemini-imagen-3"] },
        }),
      ),
    ).toEqual([
      { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6", images: true },
      { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", images: true },
    ]);

    expect(
      parseOpenCodeModelsOutput(
        "anthropic/claude-sonnet-4-6\nopenai/text-embedding-3-large\ngoogle/gemini-2.5-pro\n",
      ),
    ).toEqual([
      { id: "anthropic/claude-sonnet-4-6", label: "Claude Sonnet 4.6", images: true },
      { id: "google/gemini-2.5-pro", label: "Gemini 2.5 Pro", images: true },
    ]);

    expect(
      parseGeminiSettingsDefaultModel(JSON.stringify({ model: { name: "gemini-3-pro" } })),
    ).toBe("gemini-3-pro");

    const root = makeTempDir("loom-cli-models-");
    const homeDir = join(root, "home");
    mkdirSync(join(homeDir, ".kimi-code", "credentials"), { recursive: true });
    mkdirSync(join(homeDir, ".hermes"), { recursive: true });
    writeFileSync(
      join(homeDir, ".kimi-code", "credentials", "kimi-code.json"),
      JSON.stringify({ token: "k" }),
    );
    writeFileSync(
      join(homeDir, ".kimi-code", "config.toml"),
      `default_model = "kimi-code/k3"\n[models."kimi-code/k3"]\ndisplay_name = "K3"\nmax_context_size = 524288\ncapabilities = ["image_in"]\n`,
    );
    writeFileSync(join(homeDir, ".hermes", ".env"), "XAI_API_KEY=demo\n");
    writeFileSync(
      join(homeDir, ".hermes", "provider_models_cache.json"),
      JSON.stringify({
        anthropic: { models: ["claude-opus-4-6"] },
        gemini: { models: ["gemini-2.5-flash"] },
      }),
    );

    let probeCalls = 0;
    const manager = new LoomCliRuntimeManager({
      configFilePath: join(root, "loom-cli-config.json"),
      cipher: testCipher,
      deps: {
        homedir: () => homeDir,
        env: {},
        execFileImpl: async (file, args) => {
          probeCalls += 1;
          await new Promise((r) => setTimeout(r, 15));
          if (args[0] === "--version" && (file === "kimi" || file === "hermes")) {
            return { stdout: "1.0.0", stderr: "" };
          }
          throw new Error(`ENOENT ${file}`);
        },
      },
    });

    // Parallel listSnapshot calls share one in-flight probe (13 CLIs total)
    const [s1, s2, s3] = await Promise.all([
      manager.listSnapshot(),
      manager.listSnapshot(),
      manager.listSnapshot(),
    ]);
    expect(probeCalls).toBe(13);
    expect(s1.providers.find((p) => p.id === "kimi")?.models).toEqual([
      {
        id: "kimi-code/k3",
        label: "K3",
        images: true,
        contextWindow: 524_288,
        thinkingLevels: ["low", "medium", "high", "xhigh"],
      },
    ]);
    expect(s2.providers.find((p) => p.id === "hermes")?.models).toEqual([
      {
        id: "claude-opus-4-6",
        label: "Claude Opus 4.6",
        images: true,
        contextWindow: 200_000,
        thinkingLevels: ["low", "medium", "high", "xhigh", "max"],
      },
      {
        id: "gemini-2.5-flash",
        label: "Gemini 2.5 Flash",
        images: true,
        contextWindow: 1_048_576,
        thinkingLevels: ["minimal", "low", "medium", "high"],
      },
    ]);
    expect(s1.providers.find((p) => p.id === "grok")?.models[0]).toMatchObject({
      id: "grok-4.7",
      contextWindow: 500_000,
      thinkingLevels: ["low", "medium", "high", "xhigh"],
    });
    expect(s3.disabledCredentialIds).toEqual([]);

    // Toggle-only saveConfig updates cache without re-running subprocess probes
    const callsBeforeToggle = probeCalls;
    await manager.saveConfig("kimi", { enabled: false });
    expect(probeCalls).toBe(callsBeforeToggle);
    expect((await manager.listSnapshot()).providers.find((p) => p.id === "kimi")?.enabled).toBe(
      false,
    );

    // Credential enable/disable persists across instances
    const disabled = await manager.setCredentialEnabled("cred-1", false);
    expect(disabled.disabledCredentialIds).toEqual(["cred-1"]);
    const reloaded = new LoomCliRuntimeManager({
      configFilePath: join(root, "loom-cli-config.json"),
      cipher: testCipher,
    });
    expect([...(await reloaded.getDisabledCredentialIds())]).toEqual(["cred-1"]);
    expect((await reloaded.listSnapshot()).disabledCredentialIds).toEqual(["cred-1"]);
    await reloaded.setCredentialEnabled("cred-1", true);
    expect([...(await reloaded.getDisabledCredentialIds())]).toEqual([]);
    manager.dispose();
    reloaded.dispose();
  });
});
