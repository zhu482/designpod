import type {
  LoomMediaCliProviderId,
  LoomMediaCliStatus,
  LoomMediaVideoMode,
} from "@designpod/canvas-contracts/ipc";

/** What a host must supply so the engine can ask a local CLI to draw or film. */
export interface LoomMediaCliRenderInput {
  readonly signal?: AbortSignal | undefined;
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

export interface LoomMediaCliProbeResult {
  readonly codex: LoomMediaCliStatus;
  readonly grok: LoomMediaCliStatus;
  readonly providers?: Readonly<Partial<Record<LoomMediaCliProviderId, LoomMediaCliStatus>>>;
}

export function resolveCliStatusFromProbe(
  probe: LoomMediaCliProbeResult,
  providerId: LoomMediaCliProviderId,
): LoomMediaCliStatus {
  if (providerId === "codex") return probe.codex;
  if (providerId === "grok-cli") return probe.grok;
  return (
    probe.providers?.[providerId] ?? {
      available: false,
      message: "未检测到可用的本地 CLI 运行时。",
    }
  );
}

/**
 * Plug for local subscription CLI image and video calls (Codex, Grok, Dreamina, Kling, PixVerse, MiniMax, Ark).
 * The engine never imports a CLI, a provider driver, or an OpenBot module.
 * A host passes an implementation, or the process installs one as the runtime default.
 */
export interface LoomMediaCliAdapter {
  probe(force?: boolean): Promise<LoomMediaCliProbeResult>;
  renderCodexImage(input: LoomMediaCliRenderInput): Promise<LoomMediaCliRenderResult>;
  renderGrokImage(input: LoomMediaCliRenderInput): Promise<LoomMediaCliRenderResult>;
  renderGrokVideo(input: LoomMediaCliVideoRenderInput): Promise<LoomMediaCliRenderResult>;
  renderCliImage?(
    providerId: LoomMediaCliProviderId,
    input: LoomMediaCliRenderInput,
  ): Promise<LoomMediaCliRenderResult>;
  renderCliVideo?(
    providerId: LoomMediaCliProviderId,
    input: LoomMediaCliVideoRenderInput,
  ): Promise<LoomMediaCliRenderResult>;
}
