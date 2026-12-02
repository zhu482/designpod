import type { LoomEngineHost } from "../host.js";
import type { LoomMediaCliAdapter } from "./cli-adapter.js";

/** Process-wide plugs a host installs before it constructs media services. */
export interface LoomMediaRuntimeDefaults {
  readonly host?: Pick<LoomEngineHost, "registerSecretValue"> | undefined;
  readonly cliAdapter?: LoomMediaCliAdapter | undefined;
}

let defaults: LoomMediaRuntimeDefaults = {};

/** Merge host plugs. A later call keeps plugs it does not replace. */
export function setLoomMediaRuntimeDefaults(next: LoomMediaRuntimeDefaults): void {
  defaults = {
    host: next.host ?? defaults.host,
    cliAdapter: next.cliAdapter ?? defaults.cliAdapter,
  };
}

export function loomMediaRuntimeDefaults(): LoomMediaRuntimeDefaults {
  return defaults;
}
