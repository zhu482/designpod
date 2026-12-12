import type { LoomMediaCliStatus, LoomMediaVideoMode } from "@designpod/canvas-contracts/ipc";

/** What a host must supply so the engine can ask a local CLI to draw or film. */
export interface LoomMediaCliRenderInput {
  readonly prompt: string;
  readonly aspect?: string | undefined;
  readonly resolution?: string | undefined;
  readonly operation?: "cutout" | undefined;
  readonly referencePaths?: readonly string[] | undefined;
}

export interface LoomMediaCliVideoRenderInput {
  readonly prompt: string;
  readonly videoMode?: LoomMediaVideoMode | undefined;
  readonly aspect?: string | undefined;
  readonly resolution?: string | undefined;
  readonly length?: number | undefined;
  readonly referencePaths?: readonly string[] | undefined;
  readonly onProgress?: ((message: string) => void) | undefined;
}

export interface LoomMediaCliRenderResult {
  readonly bytes: Buffer;
  readonly suggestedExt: string;
  readonly providerNote: string;
}

/**
 * Plug for Codex and Grok CLI image and video calls.
 * The engine never imports a CLI, a provider driver, or an OpenBot module.
 * A host passes an implementation, or the process installs one as the runtime default.
 */
export interface LoomMediaCliAdapter {
  probe(force?: boolean): Promise<{ codex: LoomMediaCliStatus; grok: LoomMediaCliStatus }>;
  renderCodexImage(input: LoomMediaCliRenderInput): Promise<LoomMediaCliRenderResult>;
  renderGrokImage(input: LoomMediaCliRenderInput): Promise<LoomMediaCliRenderResult>;
  renderGrokVideo(input: LoomMediaCliVideoRenderInput): Promise<LoomMediaCliRenderResult>;
}
