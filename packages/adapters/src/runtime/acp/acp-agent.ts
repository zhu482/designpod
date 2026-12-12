/**
 * An agent CLI that runs a bot over the Agent Client Protocol. Each provider describes its own CLI
 * here; the ACP runtime is the same for all of them.
 */
export interface AcpAgentDescriptor {
  /** The deployment provider id that selects this CLI. */
  id: string;
  /** What people call the CLI, in errors. */
  label: string;
  /** The executable on the server's PATH. */
  command: string;
  /** Shown when the command is not on PATH. */
  notInstalled: string;
  /**
   * Whether the CLI passes images to its model, in the message and in tool results. It decides
   * whether the bot can see screenshots and the images people send.
   */
  acceptsImages?: boolean;
  /** How the operator signs the CLI in, shown when it says it is not signed in. */
  signIn?: string;
  /**
   * How one turn starts the CLI: with every one of its own tools, settings, instruction files and
   * plugins off, the tool server's tools allowed, and Open DesignBot's instructions as its system prompt.
   * `files` is a private folder for this turn only.
   */
  launch(input: {
    files: string;
    instructions: string;
    toolServer: string;
    env: Record<string, string>;
    thinkingLevel?: string;
  }): Promise<{ args: string[]; env: Record<string, string> }>;
  /**
   * The `_meta` every session request carries, for a CLI that takes its settings (its own tools
   * off, Open DesignBot's instructions as its system prompt) per session instead of at launch.
   */
  sessionMeta?(input: { instructions: string; toolServer?: string }): Record<string, unknown>;
  /** Whether to allow the CLI to invoke its own tools or permission requests without aborting the turn. */
  allowOwnTools?: boolean;
  /**
   * Optional allowlist of CLI-native tool names permitted alongside Open DesignBot's MCP tools
   * (e.g. web search, web fetch, or provider-unique data sources like Grok X search).
   * When set (and `allowOwnTools` is not true), matching CLI-native tools and all Loom MCP tools
   * are approved while other CLI-native tools (such as local bash/filesystem/memory tools) are
   * rejected cleanly.
   */
  allowedOwnTools?: readonly string[];
  /**
   * When `allowedOwnTools` is set and a CLI still executes a non-allowlisted built-in tool without
   * waiting for `session/request_permission` (e.g. due to inherited user settings or newly added
   * CLI tools after an upgrade), whether to hard-abort the entire turn with `OwnToolUseError`.
   * Defaults to `true` for strict callers; local personal CLIs set `false` so permission requests
   * are still politely rejected while unexpected built-in tool notifications never kill the turn.
   */
  abortOnOwnTool?: boolean;
  /**
   * Whether a cancelled/aborted turn may keep the CLI's ACP process parked warm for the next turn.
   * Defaults to true; CLIs whose ACP session state corrupts after `session/cancel` set this to false.
   */
  keepWarmAfterCancel?: boolean;
  /**
   * Whether the runtime must prepend Open DesignBot's system instructions into the ACP session prompt
   * because this CLI's `launch()` / `sessionMeta()` cannot pass a system prompt natively.
   */
  injectInstructionsInPrompt?: boolean;
  /**
   * Whether `launch()` bakes `instructions` into a startup config/profile file read once at process
   * boot (e.g. Grok `--agent-profile`, Kimi `--agent-file`, OpenCode `opencode.json`). Pre-warming
   * without real instructions is skipped for these CLIs so Turn 1 never runs with an empty prompt.
   */
  instructionsBakedAtLaunch?: boolean;
  /** The name the CLI reports a call to one of the tool server's tools under. */
  toolCallName(toolServer: string, tool: string): string;
  /**
   * The tool name a `tool_call` or `tool_call_update` reports, where the CLI puts it somewhere
   * other than the protocol's `name` field. Undefined when the update names no tool.
   */
  reportedToolName?(update: Record<string, unknown>): string | undefined;
  /**
   * Optional fast single-turn zero-tool execution path for CLIs whose persistent ACP mode still
   * exposes built-in local tools or heavy MCP servers even when `tools` is empty (e.g. Grok CLI).
   */
  runZeroToolOneShot?(input: {
    prompt: string;
    instructions: string;
    modelId: string;
    thinkingLevel?: string;
    cwd: string;
    env: Record<string, string>;
    signal: AbortSignal;
    onDelta?: (delta: string) => void;
    onActivity?: () => void;
  }): Promise<string>;
  /**
   * Whether an error answering a resume means the CLI has no such session, where it says so in a
   * way other than the protocol's invalid-params answer.
   */
  isMissingSession?(error: { code: number; message: string; data?: unknown }): boolean;
}
