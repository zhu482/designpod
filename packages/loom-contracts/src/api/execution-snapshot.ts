export type ByokChatProviderConfig = Record<string, unknown>;

export type ExecutionSnapshot =
  | { mode: 'cli'; agentId: string; model?: string; reasoning?: string; serviceTier?: string }
  | { mode: 'api'; model: string; byokProvider: ByokChatProviderConfig };
