import type { AgentRuntime } from "@opendesignbot/adapter-kit";
import {
  CLAUDE_CODE_PROVIDER_ID,
  registerClaudeCodeProvider,
} from "../providers/cli-model/claude-code/provider.js";
import { acpAgentRuntime } from "../runtime/acp/acp-runtime.js";
import { createRuntimeModels } from "../runtime/pi/pi-runtime-models.js";
import { withRuntimeModels } from "../runtime/pi/pi-runtime-scope.js";
import { agentCli, allAgentClis } from "./agent-clis.js";
import type { PersonalCliAccessCheck } from "./personal-access.js";

type PersonalCliRoute = (
  modelId: string,
  accessCheck: PersonalCliAccessCheck,
) => (runtime: AgentRuntime) => AgentRuntime;

/**
 * How each signed-in CLI runs a deployment model: one that only answers as the model inside
 * Open DesignBot's own loop, or an agent CLI that runs the bot's loop itself over the Agent Client Protocol.
 */
const routes: Record<string, PersonalCliRoute> = {
  [CLAUDE_CODE_PROVIDER_ID]: (modelId, accessCheck) => {
    const models = registerClaudeCodeProvider(createRuntimeModels(), { modelId, accessCheck });
    return (runtime) => withRuntimeModels(runtime, models);
  },
};

/**
 * Wraps every local CLI provider (Claude Code + all ACP CLIs) so any chat or bot turn targeting a
 * local CLI provider runs directly through that CLI without requiring stored API credentials.
 */
const LOCAL_CLI_KEEP_ALIVE_MS = 3 * 60_000;

export function localCliChatRuntime(
  fallback: AgentRuntime,
  accessCheck: PersonalCliAccessCheck,
): AgentRuntime {
  const withAcp = allAgentClis().reduce<AgentRuntime>(
    (next, descriptor) =>
      acpAgentRuntime(next, descriptor, {
        accessCheck,
        fallbackOnModelMismatch: true,
        keepAliveMs: LOCAL_CLI_KEEP_ALIVE_MS,
      }),
    fallback,
  );
  return {
    describe: () => withAcp.describe(),
    abort: (runId) => withAcp.abort(runId),
    async *run(request, context) {
      if (request.model.provider !== CLAUDE_CODE_PROVIDER_ID) {
        yield* withAcp.run(request, context);
        return;
      }
      const models = registerClaudeCodeProvider(createRuntimeModels(), {
        modelId: request.model.id,
        accessCheck,
      });
      yield* withRuntimeModels(withAcp, models).run(request, context);
    },
  };
}

/**
 * Runs a runtime's calls to `provider` through a person's own signed-in CLI, or undefined when it
 * is not such a provider. Usage counts against that person's plan, so its cost is unknown, not $0.
 */
export function personalCliRuntime(
  provider: string,
  modelId: string,
  accessCheck: PersonalCliAccessCheck,
): ((runtime: AgentRuntime) => AgentRuntime) | undefined {
  if (Object.hasOwn(routes, provider)) return routes[provider]!(modelId, accessCheck);
  const descriptor = agentCli(provider);
  return descriptor
    ? (runtime) => acpAgentRuntime(runtime, descriptor, { accessCheck })
    : undefined;
}
