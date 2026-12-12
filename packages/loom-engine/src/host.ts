import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

/**
 * What a process supplies when it runs the Loom engine.
 * OpenBot, a web backend, and an MCP or CLI plugin can each supply one
 * and then read and write the same files.
 */
export interface LoomEngineHost {
  /** Absolute directory for engine-owned data, such as the personal library. */
  resolveDataDir(): string;
  /** Ask the host to treat `secret` as sensitive in logs and crash reports. */
  registerSecretValue?: (secret: string) => void;
}

export interface LoomEngineHostOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
  readonly registerSecretValue?: (secret: string) => void;
}

/** `DESIGNPOD_DATA_DIR` when it is set, otherwise `~/Loom`. Relative overrides resolve from the cwd. */
export function resolveLoomDataDir(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
  const override = env.DESIGNPOD_DATA_DIR?.trim();
  if (override) return isAbsolute(override) ? override : resolve(override);
  return join(home, "Loom");
}

export function createDefaultLoomEngineHost(options: LoomEngineHostOptions = {}): LoomEngineHost {
  const env = options.env ?? process.env;
  const homeDir = options.homeDir ?? homedir();
  const host: LoomEngineHost = {
    resolveDataDir: () => resolveLoomDataDir(env, homeDir),
  };
  if (options.registerSecretValue) host.registerSecretValue = options.registerSecretValue;
  return host;
}
