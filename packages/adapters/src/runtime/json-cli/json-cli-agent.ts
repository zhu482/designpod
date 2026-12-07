/**
 * A non-ACP agent CLI that emits newline-delimited JSON events over stdout. Each provider
 * supplies a thin descriptor (`buildInvocation` + `createLineParser`); the shared JSON-CLI
 * runtime owns process spawning, session reuse, abort/timeout handling, and event streaming.
 */
export type JsonCliAction =
  | { kind: "session"; sessionId: string }
  | { kind: "text"; text: string; cumulative?: boolean }
  | { kind: "thinking"; active: boolean; delta?: string }
  | { kind: "progress"; text: string }
  | {
      kind: "usage";
      inputTokens: number | null;
      outputTokens: number | null;
      cacheReadTokens?: number | null;
      cacheWriteTokens?: number | null;
    }
  | { kind: "error"; message: string }
  | { kind: "final"; text?: string };

export interface JsonCliLineParser {
  consumeLine(line: string): JsonCliAction[];
  finish?(): JsonCliAction[];
}

export interface JsonCliDescriptor {
  /** The adapter provider id that routes chat turns to this CLI. */
  readonly id: string;
  /** Human-readable CLI label used in user-facing error messages. */
  readonly label: string;
  /** Executable command name or path. */
  readonly command: string;
  /** Shown when the CLI binary cannot be spawned (`ENOENT`). */
  readonly notInstalled: string;
  /** Shown when the CLI rejects an unauthenticated request. */
  readonly signIn: string;
  /** Whether the CLI accepts local image file paths on the turn invocation. */
  readonly acceptsImages?: boolean;
  /** Whether the CLI supports mounting Loom's loopback HTTP MCP tool server. */
  readonly supportsMcpTools?: boolean;
  /** CLI-specific environment variable names allowed through `cliEnv`. */
  readonly ownEnvNames?: readonly string[];
  buildInvocation(input: {
    prompt: string;
    instructions: string;
    modelId: string;
    thinkingLevel?: string;
    sessionId?: string;
    cwd: string;
    env: Record<string, string>;
    imagePaths: readonly string[];
    mcpServer?: { readonly name: string; readonly url: string; readonly authHeader: string };
  }): { args: string[]; stdin?: string; env?: Record<string, string> };
  createLineParser(): JsonCliLineParser;
}
