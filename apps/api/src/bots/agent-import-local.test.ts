import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Actor, Bot } from "@designpod/contracts";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentImportServices } from "./agent-import.js";
import {
  detectLocalAgentImportSources,
  readLocalAgentImportSource,
} from "./agent-import-local.js";

const actor: Actor = {
  userId: "user-1",
  spaceId: "space-1",
  email: "user@example.test",
  isDeploymentOwner: false,
};

function fakeDb(): never {
  return new Proxy(
    {},
    {
      get: () =>
        new Proxy(
          {},
          {
            get: (_, method: string) => async () =>
              method === "findMany" ? [] : method === "findFirstOrThrow" ? { id: "thread-1" } : null,
          },
        ),
    },
  ) as never;
}

const bot = { id: "bot-1", threadId: "thread-1", name: "Imported" } as Bot;

function services(): AgentImportServices {
  const db = fakeDb();
  return {
    prisma: db,
    createBot: async () => bot,
    hasModelConnection: async () => false,
    connectedProviders: async () => new Set(),
    mcpCredentialValues: async () => null,
    validateBotModel: async () => "Connect that model provider first",
    stdioAllowed: async () => () => false,
    prepareModelKey: async () => ({}),
    writeModelKey: async () => ({ id: "cred-1", secretId: "secret-1", provider: "openrouter" }),
    afterModelKey: () => undefined,
    prepareMcpServer: async () => null,
    insertMcpServer: async () => {
      throw new Error("not used");
    },
    findBot: async () => bot,
    routineTriggers: { messageProviders: [], email: false },
    assertRoutineSchedule: () => undefined,
    routineNextRunAt: () => null,
    routineRowData: (_actor, input) => ({ ...input }) as never,
    announceRoutine: async () => undefined,
    notifyThread: async () => undefined,
  };
}

const tempRoots: string[] = [];

async function makeTempHome() {
  const dir = await mkdtemp(join(tmpdir(), "agent-import-local-"));
  tempRoots.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("detectLocalAgentImportSources", () => {
  it("returns empty when disabled or no assistant directories exist", async () => {
    const home = await makeTempHome();
    await mkdir(join(home, ".hermes"));
    await writeFile(join(home, ".hermes", "MEMORY.md"), "# Memory\nKeep it concise.");

    expect(await detectLocalAgentImportSources({ enabled: false, homeDir: home })).toEqual([]);
    expect(
      await detectLocalAgentImportSources({ enabled: true, homeDir: await makeTempHome() }),
    ).toEqual([]);
  });

  it("ignores empty directories and returns detected local assistant folders", async () => {
    const home = await makeTempHome();
    await mkdir(join(home, ".openclaw"));
    await mkdir(join(home, ".hermes", "memories"), { recursive: true });
    await writeFile(join(home, ".hermes", "memories", "MEMORY.md"), "Remember design specs.");

    const detected = await detectLocalAgentImportSources({ enabled: true, homeDir: home });
    expect(detected).toEqual([{ id: "hermes", name: "Hermes", displayPath: "~/.hermes" }]);

    await mkdir(join(home, ".openclaw", "workspace"), { recursive: true });
    await writeFile(join(home, ".openclaw", "workspace", "SOUL.md"), "# Soul\nBe helpful.");
    const both = await detectLocalAgentImportSources({ enabled: true, homeDir: home });
    expect(both).toEqual([
      { id: "hermes", name: "Hermes", displayPath: "~/.hermes" },
      { id: "openclaw", name: "OpenClaw", displayPath: "~/.openclaw" },
    ]);
  });
});

describe("readLocalAgentImportSource", () => {
  it("rejects calls when local import is disabled", async () => {
    const home = await makeTempHome();
    await expect(
      readLocalAgentImportSource(services(), actor, { id: "hermes", includeSecrets: false }, {
        enabled: false,
        homeDir: home,
      }),
    ).rejects.toThrow("Local agent import is only available on this device.");
  });

  it("reads local Hermes files, detects available secrets, and ignores escaping symlinks", async () => {
    const home = await makeTempHome();
    const outside = await makeTempHome();
    await writeFile(join(outside, "SECRET.md"), "Do not leak me");

    await mkdir(join(home, ".hermes", "memories"), { recursive: true });
    await writeFile(join(home, ".hermes", "HERMES.md"), "# Hermes\nDirect style.");
    await writeFile(join(home, ".hermes", "memories", "MEMORY.md"), "Prefers clean SVG diagrams.");
    await writeFile(join(home, ".hermes", ".env"), "OPENAI_API_KEY=sk-test-123\n");
    await symlink(join(outside, "SECRET.md"), join(home, ".hermes", "SOUL.md"));

    const withoutSecrets = await readLocalAgentImportSource(
      services(),
      actor,
      { id: "hermes", includeSecrets: false },
      { enabled: true, homeDir: home },
    );

    expect(withoutSecrets.plan.source).toBe("hermes");
    expect(withoutSecrets.secretsAvailable).toBe(true);
    expect(withoutSecrets.plan.apiKeys).toEqual([]);
    expect(withoutSecrets.files.some((f) => f.content.includes("Do not leak me"))).toBe(false);
    expect(withoutSecrets.plan.instructions.some((i) => i.content.includes("Direct style."))).toBe(
      true,
    );

    const withSecrets = await readLocalAgentImportSource(
      services(),
      actor,
      { id: "hermes", includeSecrets: true },
      { enabled: true, homeDir: home },
    );
    expect(withSecrets.plan.apiKeys.length).toBeGreaterThan(0);
  });
});
