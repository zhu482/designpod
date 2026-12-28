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
  parseCodexModelsCache,
  parseCursorModelsOutput,
  parseGeminiSettingsDefaultModel,
  parseGrokModelsOutput,
  parseHermesModelsCache,
  parseKimiConfigTomlModels,
  parseOpenCodeModelsOutput,
  withCliModelMeta,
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
  readonly stdinChunks: string[] = [];
  readonly stdin = {
    write: (chunk: string) => {
      this.stdinChunks.push(chunk);
      return true;
    },
  };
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
    mkdirSync(join(homeDir, ".gemini", "antigravity-acp"), { recursive: true });
    writeFileSync(
      join(homeDir, ".gemini", "antigravity-acp", "antigravity-oauth-token"),
      "oauth-token-payload",
    );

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
          if (file === "agy" && args[0] === "--version") {
            return { stdout: "1.6.4", stderr: "" };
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
    const grok = snapshot.providers.find((p) => p.id === "grok");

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
    expect(grok?.installed).toBe(false);
    expect(grok?.enabled).toBe(false);
    expect(snapshot.providers.find((p) => p.id === "gemini-cli")).toBeUndefined();
    expect(snapshot.providers.find((p) => p.id === "antigravity")).toMatchObject({
      installed: true,
      version: "1.6.4",
      loggedIn: true,
      adapterProviderId: "antigravity-cli",
    });

    // Uninstalled / unlogged-in CLIs cannot be enabled
    await expect(manager.saveConfig("grok", { enabled: true })).rejects.toThrow(/登录后再启用/);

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
      /DESIGNPOD_CLI_MANAGEMENT_ENABLED/,
    );
  });

  it("supports interactive paste-code login for Antigravity CLI without leaking codes or false device codes", async () => {
    const root = makeTempDir("loom-cli-agy-login-");
    const processes: Array<{ command: string; args: readonly string[]; child: FakeChildProcess }> =
      [];

    const manager = new LoomCliRuntimeManager({
      configFilePath: join(root, "loom-cli-config.json"),
      cipher: testCipher,
      managementEnabled: true,
      deps: {
        homedir: () => root,
        env: {},
        execFileImpl: async () => ({ stdout: "1.6.4", stderr: "" }),
        spawnImpl: (command, args) => {
          const child = new FakeChildProcess();
          processes.push({ command, args, child });
          return child;
        },
      },
    });

    const job = await manager.startAction("antigravity", "login");
    expect(processes[0]?.command).toBe("agy");
    expect(processes[0]?.args).toEqual(["acp", "--login"]);

    processes[0]!.child.stdout.write(
      "Open this link in a browser to log in with Google:\n\n" +
        "  https://accounts.google.com/o/oauth2/auth?client_id=1071&code_challenge=ABCD-1234&redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback\n\n" +
        "Then paste the authorization code, or the full URL of the page you land on, and press Enter:\n",
    );
    await new Promise((r) => setTimeout(r, 15));

    const waiting = manager.getJob(job.jobId);
    expect(waiting?.verificationUrl).toContain("https://accounts.google.com/o/oauth2/auth");
    expect(waiting?.deviceCode).toBeUndefined();
    expect(waiting?.awaitingInput).toBe(true);

    const submitted = manager.submitJobInput(job.jobId, "  4/0AbcoTestCode123  \n");
    expect(submitted?.awaitingInput).toBe(false);
    expect(processes[0]?.child.stdinChunks).toEqual(["4/0AbcoTestCode123\n"]);
    expect(submitted?.logs.join("\n")).not.toContain("4/0AbcoTestCode123");

    processes[0]!.child.emit("close", 0, null);
    expect(manager.getJob(job.jobId)?.status).toBe("succeeded");
    expect(manager.getJob(job.jobId)?.awaitingInput).toBe(false);
    manager.dispose();
  });

  it("exposes supported active CLIs (excluding hidden gemini-cli/pi) and probes auth", async () => {
    const root = makeTempDir("loom-cli-expanded-");
    const homeDir = join(root, "home");
    mkdirSync(join(homeDir, ".cursor"), { recursive: true });
    mkdirSync(join(homeDir, ".grok"), { recursive: true });
    mkdirSync(join(homeDir, ".kimi-code", "credentials"), { recursive: true });
    mkdirSync(join(homeDir, ".hermes"), { recursive: true });
    mkdirSync(join(homeDir, ".dsh"), { recursive: true });
    writeFileSync(
      join(homeDir, ".cursor", "auth.json"),
      JSON.stringify({ accessToken: "cur-tok" }),
    );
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
      "dreamina-cli",
      "kling-cli",
      "pixverse-cli",
      "minimax-cli",
      "ark-cli",
      "opencode",
      "antigravity",
      "kimi",
      "hermes",
      "deepseek-cli",
      "devin",
      "trae-cli",
    ]);

    for (const id of ["codex", "cursor-agent", "deepseek-cli", "devin"] as const) {
      const entry = snapshot.providers.find((p) => p.id === id);
      expect(entry?.runtimeSupported).toBe(true);
      expect(entry?.adapterProviderId).toBeTruthy();
      expect(entry?.models.length).toBeGreaterThan(0);
    }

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

  it("rejects non-credential config files as false-positive CLI logins", async () => {
    const root = makeTempDir("loom-cli-strict-auth-");
    const homeDir = join(root, "home");
    mkdirSync(join(homeDir, ".cursor"), { recursive: true });
    mkdirSync(join(homeDir, ".codex"), { recursive: true });
    mkdirSync(join(homeDir, ".grok"), { recursive: true });
    mkdirSync(join(homeDir, ".hermes"), { recursive: true });
    // Plain settings or empty/comment-only files must NOT report loggedIn: true.
    writeFileSync(join(homeDir, ".cursor", "cli-config.json"), JSON.stringify({ model: "auto" }));
    writeFileSync(join(homeDir, ".codex", "auth.json"), JSON.stringify({ auth_mode: "none" }));
    writeFileSync(join(homeDir, ".grok", "auth.json"), JSON.stringify({ token: "" }));
    writeFileSync(join(homeDir, ".hermes", ".env"), "# comment only\nXAI_API_KEY=\n");

    const manager = new LoomCliRuntimeManager({
      configFilePath: join(root, "loom-cli-config.json"),
      cipher: testCipher,
      managementEnabled: true,
      deps: {
        homedir: () => homeDir,
        env: {},
        execFileImpl: async (file, args) => {
          if (args[0] === "--version") {
            return { stdout: "1.0.0", stderr: "" };
          }
          if (file === "cursor-agent" && args[0] === "status") {
            return { stdout: "Not logged in", stderr: "" };
          }
          throw new Error(`ENOENT ${file}`);
        },
      },
    });

    const snapshot = await manager.listSnapshot();
    for (const id of ["cursor-agent", "codex", "grok", "hermes"] as const) {
      const entry = snapshot.providers.find((p) => p.id === id);
      expect(entry?.installed).toBe(true);
      expect(entry?.loggedIn).toBe(false);
    }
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
      JSON.stringify({ access_token: "k" }),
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

    // Parallel listSnapshot calls share one in-flight probe (16 visible CLIs total)
    const [s1, s2, s3] = await Promise.all([
      manager.listSnapshot(),
      manager.listSnapshot(),
      manager.listSnapshot(),
    ]);
    expect(probeCalls).toBe(16);
    expect(s1.providers.find((p) => p.id === "kimi")?.models).toEqual([
      {
        id: "kimi-code/k3",
        label: "K3",
        images: true,
        contextWindow: 524_288,
        thinkingLevels: [],
      },
    ]);
    expect(s2.providers.find((p) => p.id === "hermes")?.models).toEqual([
      {
        id: "claude-opus-4-6",
        label: "Claude Opus 4.6",
        images: true,
        contextWindow: 200_000,
        thinkingLevels: [],
      },
      {
        id: "gemini-2.5-flash",
        label: "Gemini 2.5 Flash",
        images: true,
        contextWindow: 1_048_576,
        thinkingLevels: [],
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

  it("handles Codex cache discovery, Devin credentials.toml, OpenCode authOptional, and sanitized Claude auth", async () => {
    const root = makeTempDir("loom-cli-fixes-");
    const homeDir = join(root, "home");
    mkdirSync(join(homeDir, ".codex"), { recursive: true });
    mkdirSync(join(homeDir, ".local", "share", "devin"), { recursive: true });
    writeFileSync(join(homeDir, ".codex", "auth.json"), JSON.stringify({ access_token: "tok" }));
    writeFileSync(
      join(homeDir, ".codex", "models_cache.json"),
      JSON.stringify({
        models: [
          {
            slug: "gpt-6.1-terra",
            display_name: "GPT-6.1 Terra",
            visibility: "list",
            supported_in_api: true,
          },
          {
            slug: "gpt-hidden",
            display_name: "Hidden",
            visibility: "hide",
            supported_in_api: true,
          },
          {
            slug: "gpt-unsupported",
            display_name: "No API",
            visibility: "list",
            supported_in_api: false,
          },
          {
            slug: "gpt-5.6-luna",
            display_name: "GPT-5.6 Luna",
            visibility: "list",
            supported_in_api: true,
          },
        ],
      }),
    );
    writeFileSync(
      join(homeDir, ".local", "share", "devin", "credentials.toml"),
      'token = "devin-tok"\n',
    );

    expect(
      parseCodexModelsCache(
        '{"models":[{"slug":"a","visibility":"list"},{"slug":"b","visibility":"hide"}]}',
      ),
    ).toEqual([{ id: "a", label: "A", images: true }]);

    expect(
      parseCodexModelsCache(
        JSON.stringify({
          models: [
            {
              slug: "gpt-5.3-codex",
              display_name: "GPT-5.3 Codex",
              visibility: "list",
              context_window: 400000,
              supported_reasoning_levels: [
                { effort: "low" },
                { effort: "medium" },
                { effort: "high" },
                { effort: "xhigh" },
                { effort: "max" },
              ],
            },
            {
              slug: "gpt-4o",
              display_name: "GPT-4o",
              visibility: "list",
              context_window: 128000,
              supported_reasoning_levels: [],
            },
          ],
        }),
      ),
    ).toEqual([
      {
        id: "gpt-5.3-codex",
        label: "GPT-5.3 Codex",
        images: true,
        contextWindow: 400000,
        thinkingLevels: ["low", "medium", "high", "xhigh"],
      },
      {
        id: "gpt-4o",
        label: "GPT-4o",
        images: true,
        contextWindow: 128000,
        thinkingLevels: [],
      },
    ]);

    const cursorOutput = Array.from({ length: 24 }, (_, idx) =>
      idx === 20 ? "grok-4.7-medium - Grok 4.7 Medium" : `model-${idx} - Model ${idx}`,
    ).join("\n");
    expect(parseCursorModelsOutput(cursorOutput).some((m) => m.id === "grok-4.7-medium")).toBe(
      true,
    );

    let sawClaudeEnvLeaks = false;
    const manager = new LoomCliRuntimeManager({
      configFilePath: join(root, "loom-cli-config.json"),
      cipher: testCipher,
      deps: {
        homedir: () => homeDir,
        env: {
          ANTHROPIC_API_KEY: "proxy-key",
          ANTHROPIC_AUTH_TOKEN: "proxy-tok",
          ANTHROPIC_BASE_URL: "https://proxy.example",
        },
        execFileImpl: async (file, args, options) => {
          if (file === "claude" && args[0] === "--version")
            return { stdout: "2.1.224", stderr: "" };
          if (file === "claude" && args[0] === "auth") {
            const envObj = options?.env ?? {};
            if (
              envObj.ANTHROPIC_API_KEY ||
              envObj.ANTHROPIC_AUTH_TOKEN ||
              envObj.ANTHROPIC_BASE_URL
            ) {
              sawClaudeEnvLeaks = true;
            }
            return { stdout: '{"loggedIn":false}', stderr: "" };
          }
          if (file === "codex" && args[0] === "--version") return { stdout: "0.162.1", stderr: "" };
          if (file === "devin" && args[0] === "--version")
            return { stdout: "3000.12.57", stderr: "" };
          if (file === "opencode" && args[0] === "--version")
            return { stdout: "2.1.0", stderr: "" };
          throw new Error(`ENOENT ${file}`);
        },
        spawnImpl: () => {
          const proc = new FakeChildProcess();
          queueMicrotask(() => proc.emit("exit", 1));
          return proc;
        },
      },
    });

    const snapshot = await manager.listSnapshot({ checkUpdates: false });
    expect(sawClaudeEnvLeaks).toBe(false);

    const claude = snapshot.providers.find((p) => p.id === "claude-code");
    expect(claude).toMatchObject({ installed: true, loggedIn: false, enabled: false });

    const devin = snapshot.providers.find((p) => p.id === "devin");
    expect(devin).toMatchObject({ installed: true, loggedIn: true, enabled: true });

    const codex = snapshot.providers.find((p) => p.id === "codex");
    expect(codex?.models.map((m) => m.id)).toEqual(["gpt-6.1-terra", "gpt-5.6-luna", "default"]);

    const opencode = snapshot.providers.find((p) => p.id === "opencode");
    expect(opencode).toMatchObject({
      installed: true,
      authOptional: true,
      enabled: true,
    });

    const activeIds = (await manager.listActiveChatProviders()).map((p) => p.id);
    expect(activeIds).toContain("opencode");
    expect(activeIds).toContain("devin");
    expect(activeIds).not.toContain("claude-code");

    manager.dispose();

    // Clean environment: OpenCode stays loggedIn: false, authOptional: true, enabled: true and toggleable;
    // adding ~/.config/opencode/opencode.json with custom provider marks loggedIn: true.
    const cleanRoot = makeTempDir("loom-cli-opencode-");
    const cleanHome = join(cleanRoot, "home");
    mkdirSync(join(cleanHome, ".config", "opencode"), { recursive: true });
    const ocManager = new LoomCliRuntimeManager({
      configFilePath: join(cleanRoot, "loom-cli-config.json"),
      cipher: testCipher,
      deps: {
        homedir: () => cleanHome,
        env: {},
        execFileImpl: async (file, args) => {
          if (file === "opencode" && args[0] === "--version")
            return { stdout: "2.1.0", stderr: "" };
          throw new Error(`ENOENT ${file}`);
        },
        spawnImpl: () => {
          const proc = new FakeChildProcess();
          queueMicrotask(() => proc.emit("exit", 1));
          return proc;
        },
      },
    });

    const ocSnap1 = await ocManager.listSnapshot({ checkUpdates: false });
    expect(ocSnap1.providers.find((p) => p.id === "opencode")).toMatchObject({
      installed: true,
      loggedIn: false,
      authOptional: true,
      enabled: true,
    });
    expect((await ocManager.listActiveChatProviders()).map((p) => p.id)).toContain("opencode");

    await ocManager.saveConfig("opencode", { enabled: false });
    expect((await ocManager.listActiveChatProviders()).map((p) => p.id)).not.toContain("opencode");
    await ocManager.saveConfig("opencode", { enabled: true });
    expect((await ocManager.listActiveChatProviders()).map((p) => p.id)).toContain("opencode");

    writeFileSync(
      join(cleanHome, ".config", "opencode", "opencode.json"),
      JSON.stringify({ provider: { myproxy: { npm: "@ai-sdk/openai-compatible" } } }),
    );
    const ocSnap2 = await ocManager.listSnapshot({ checkUpdates: true });
    expect(ocSnap2.providers.find((p) => p.id === "opencode")).toMatchObject({
      installed: true,
      loggedIn: true,
      authOptional: true,
      enabled: true,
    });
    ocManager.dispose();

    // Kimi empty token / 0-byte oauth file must stay loggedIn: false;
    // DeepSeek must expose loginSupported: false & reject non-interactive login;
    // Adapter provider env lookup must decrypt & sync across manager instances via mtime reload.
    const edgeRoot = makeTempDir("loom-cli-edge-");
    const edgeHome = join(edgeRoot, "home");
    mkdirSync(join(edgeHome, ".kimi-code", "credentials"), { recursive: true });
    mkdirSync(join(edgeHome, ".kimi-code", "oauth"), { recursive: true });
    writeFileSync(
      join(edgeHome, ".kimi-code", "credentials", "kimi-code.json"),
      JSON.stringify({ access_token: "", refresh_token: "", expires_at: 0 }),
    );
    writeFileSync(join(edgeHome, ".kimi-code", "oauth", "kimi-code"), "");

    const edgeCfg = join(edgeRoot, "loom-cli-config.json");
    const edgeMgrA = new LoomCliRuntimeManager({
      configFilePath: edgeCfg,
      cipher: testCipher,
      managementEnabled: true,
      deps: {
        homedir: () => edgeHome,
        env: {},
        execFileImpl: async (file, args) => {
          if (file === "kimi" && args[0] === "--version") return { stdout: "2.0.2", stderr: "" };
          if (file === "dsh" && args[0] === "--version")
            return { stdout: "0.2.0-rc.2", stderr: "" };
          if (file === "codex" && args[0] === "--version") return { stdout: "0.162.1", stderr: "" };
          if (file === "cursor-agent" && args[0] === "--version")
            return { stdout: "2026.08.04", stderr: "" };
          throw new Error(`ENOENT ${file}`);
        },
        spawnImpl: () => {
          const proc = new FakeChildProcess();
          queueMicrotask(() => proc.emit("exit", 1));
          return proc;
        },
      },
    });
    const edgeMgrB = new LoomCliRuntimeManager({
      configFilePath: edgeCfg,
      cipher: testCipher,
      deps: { homedir: () => edgeHome, env: {} },
    });

    const edgeSnap = await edgeMgrA.listSnapshot({ checkUpdates: false });
    expect(edgeSnap.providers.find((p) => p.id === "kimi")).toMatchObject({
      installed: true,
      loggedIn: false,
      enabled: false,
    });
    expect(edgeSnap.providers.find((p) => p.id === "deepseek-cli")).toMatchObject({
      installed: true,
      loginSupported: false,
    });
    await expect(edgeMgrA.startAction("deepseek-cli", "login")).rejects.toThrow(
      /不支持非交互一键登录/,
    );

    expect(await edgeMgrB.getResolvedEnvForAdapterProvider("codex-cli")).toEqual({});
    await edgeMgrA.saveConfig("codex", {
      envVars: [{ key: "OPENAI_API_KEY", value: "sk-codex-override", sensitive: true }],
    });
    await edgeMgrA.saveConfig("cursor-agent", {
      envVars: [{ key: "CURSOR_API_KEY", value: "cur-secret-override", sensitive: true }],
    });
    expect(await edgeMgrB.getResolvedEnvForAdapterProvider("codex-cli")).toEqual({
      OPENAI_API_KEY: "sk-codex-override",
    });
    expect(await edgeMgrB.getResolvedEnvForAdapterProvider("cursor-agent-cli")).toEqual({
      CURSOR_API_KEY: "cur-secret-override",
    });

    const claudeStatus = edgeSnap.providers.find((p) => p.id === "claude-code");
    expect(claudeStatus?.supportsPromptCache).toBeUndefined();
    expect(claudeStatus?.supportsCompactWindow).toBeUndefined();
    expect(edgeSnap.providers.find((p) => p.id === "grok")?.models.every((m) => !m.images)).toBe(
      true,
    );
    expect(edgeSnap.providers.find((p) => p.id === "devin")?.models.every((m) => !m.images)).toBe(
      true,
    );
    expect(edgeSnap.providers.find((p) => p.id === "codex")?.models[0]?.images).toBe(true);

    // Per-CLI & per-model thinking level accuracy: no fake levels on cursor-agent, cap codex at xhigh
    expect(
      withCliModelMeta("cursor-agent", [
        { id: "claude-4.5-sonnet", label: "Claude 4.5 Sonnet" },
        { id: "gpt-5", label: "GPT-5" },
      ]),
    ).toEqual([
      {
        id: "claude-4.5-sonnet",
        label: "Claude 4.5 Sonnet",
        contextWindow: 200_000,
        thinkingLevels: [],
      },
      { id: "gpt-5", label: "GPT-5", contextWindow: 400_000, thinkingLevels: [] },
    ]);
    expect(
      withCliModelMeta("codex", [
        {
          id: "gpt-5.3-codex",
          label: "GPT-5.3 Codex",
          thinkingLevels: ["low", "high", "xhigh", "max"],
        },
        { id: "o3", label: "o3" },
        { id: "gpt-4o", label: "GPT-4o" },
      ]),
    ).toEqual([
      {
        id: "gpt-5.3-codex",
        label: "GPT-5.3 Codex",
        contextWindow: 400_000,
        thinkingLevels: ["low", "high", "xhigh"],
      },
      {
        id: "o3",
        label: "o3",
        contextWindow: 400_000,
        thinkingLevels: ["low", "medium", "high"],
      },
      {
        id: "gpt-4o",
        label: "GPT-4o",
        contextWindow: 200_000,
        thinkingLevels: [],
      },
    ]);
    expect(
      withCliModelMeta("grok", [
        { id: "grok-4.7", label: "Grok 4.7" },
        { id: "grok-4-non-reasoning", label: "Grok 4 Non-Reasoning" },
      ]),
    ).toEqual([
      {
        id: "grok-4.7",
        label: "Grok 4.7",
        contextWindow: 500_000,
        thinkingLevels: ["low", "medium", "high", "xhigh"],
      },
      {
        id: "grok-4-non-reasoning",
        label: "Grok 4 Non-Reasoning",
        contextWindow: 500_000,
        thinkingLevels: [],
      },
    ]);

    edgeMgrA.dispose();
    edgeMgrB.dispose();
  });

  it("clears #inFlightProbe after completion so invalidateModelCaches re-reads updated CLI models", async () => {
    const root = makeTempDir("loom-cli-invalidate-");
    const homeDir = join(root, "home");
    mkdirSync(join(homeDir, ".codex"), { recursive: true });
    writeFileSync(join(homeDir, ".codex", "auth.json"), JSON.stringify({ access_token: "tok-1" }));
    writeFileSync(
      join(homeDir, ".codex", "models_cache.json"),
      JSON.stringify({
        models: [{ slug: "gpt-codex-v1", visibility: "list", supported_in_api: true }],
      }),
    );

    const manager = new LoomCliRuntimeManager({
      configFilePath: join(root, "loom-cli-config.json"),
      cipher: testCipher,
      managementEnabled: true,
      deps: {
        homedir: () => homeDir,
        env: {},
        execFileImpl: async (file, args) => {
          if (file === "codex" && args[0] === "--version") {
            return { stdout: "0.170.0", stderr: "" };
          }
          throw new Error(`ENOENT ${file}`);
        },
      },
    });

    const snap1 = await manager.listSnapshot({ checkUpdates: false });
    expect(snap1.providers.find((p) => p.id === "codex")?.models.map((m) => m.id)).toContain(
      "gpt-codex-v1",
    );

    // Update the local cache file and invalidate: next snapshot MUST re-probe and pick up v2.
    writeFileSync(
      join(homeDir, ".codex", "models_cache.json"),
      JSON.stringify({
        models: [{ slug: "gpt-codex-v2", visibility: "list", supported_in_api: true }],
      }),
    );
    manager.invalidateModelCaches();

    const snap2 = await manager.listSnapshot({ checkUpdates: false });
    expect(snap2.providers.find((p) => p.id === "codex")?.models.map((m) => m.id)).toContain(
      "gpt-codex-v2",
    );
    manager.dispose();
  });
});
