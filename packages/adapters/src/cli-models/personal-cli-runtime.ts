import type { AgentRuntime } from "@opendesignbot/adapter-kit";
import {
  CLAUDE_CODE_PROVIDER_ID,
  registerClaudeCodeProvider,
} from "../providers/cli-model/claude-code/provider.js";
import { acpAgentRuntime } from "../runtime/acp/acp-runtime.js";
import { jsonCliAgentRuntime } from "../runtime/json-cli/json-cli-runtime.js";
import { createRuntimeModels } from "../runtime/pi/pi-runtime-models.js";
import { withRuntimeModels } from "../runtime/pi/pi-runtime-scope.js";
import { agentCli, allAgentClis } from "./agent-clis.js";
import { allJsonClis, jsonCli } from "./json-clis.js";
import type { PersonalCliAccessCheck } from "./personal-access.js";

type PersonalCliRoute = (
  modelId: string,
  accessCheck: PersonalCliAccessCheck,
  resolveCliEnv?: (adapterProviderId: string) => Promise<Record<string, string>>,
) => (runtime: AgentRuntime) => AgentRuntime;

/**
 * How each signed-in CLI runs a deployment model: one that only answers as the model inside
 * Open DesignBot's own loop, or an agent CLI that runs the bot's loop itself over ACP or JSON-stream.
 */
const routes: Record<string, PersonalCliRoute> = {
  [CLAUDE_CODE_PROVIDER_ID]: (modelId, accessCheck, resolveCliEnv) => {
    const models = registerClaudeCodeProvider(createRuntimeModels(), {
      modelId,
      accessCheck,
      resolveCliEnv,
    });
    return (runtime) => withRuntimeModels(runtime, models);
  },
};

/**
 * Wraps every local CLI provider (Claude Code + all ACP CLIs + all JSON-stream CLIs) so any chat
 * or bot turn targeting a local CLI provider runs directly through that CLI without stored keys.
 */
const LOCAL_CLI_KEEP_ALIVE_MS = 30 * 60_000;

export function localCliChatRuntime(
  fallback: AgentRuntime,
  accessCheck: PersonalCliAccessCheck,
  options: {
    resolveCliEnv?: (adapterProviderId: string) => Promise<Record<string, string>>;
    isProviderDisabled?: (adapterProviderId: string) => boolean;
  } = {},
): AgentRuntime {
  const withAcp = allAgentClis().reduce<AgentRuntime>(
    (next, descriptor) =>
      acpAgentRuntime(next, descriptor, {
        accessCheck,
        fallbackOnModelMismatch: true,
        keepAliveMs: LOCAL_CLI_KEEP_ALIVE_MS,
        resolveCliEnv: options.resolveCliEnv,
      }),
    fallback,
  );
  const withAllClis = allJsonClis().reduce<AgentRuntime>(
    (next, descriptor) =>
      jsonCliAgentRuntime(next, descriptor, {
        accessCheck,
        fallbackOnModelMismatch: true,
        resolveCliEnv: options.resolveCliEnv,
      }),
    withAcp,
  );
  return {
    describe: () => withAllClis.describe(),
    abort: (runId) => withAllClis.abort(runId),
    async *run(request, context) {
      const providerId = request.model.provider;
      const isLocalCli =
        providerId === CLAUDE_CODE_PROVIDER_ID ||
        Boolean(agentCli(providerId)) ||
        Boolean(jsonCli(providerId));
      if (isLocalCli && options.isProviderDisabled?.(providerId)) {
        throw new Error(`本地 CLI 引擎「${providerId}」已在设置中停用，请重新启用或切换其他模型。`);
      }
      if (providerId !== CLAUDE_CODE_PROVIDER_ID) {
        yield* withAllClis.run(request, context);
        return;
      }
      const models = registerClaudeCodeProvider(createRuntimeModels(), {
        modelId: request.model.id,
        accessCheck,
        resolveCliEnv: options.resolveCliEnv,
      });
      yield* withRuntimeModels(withAllClis, models).run(request, context);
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
  options: {
    resolveCliEnv?: (adapterProviderId: string) => Promise<Record<string, string>>;
  } = {},
): ((runtime: AgentRuntime) => AgentRuntime) | undefined {
  if (Object.hasOwn(routes, provider)) {
    return routes[provider]!(modelId, accessCheck, options.resolveCliEnv);
  }
  const acpDescriptor = agentCli(provider);
  if (acpDescriptor) {
    return (runtime) =>
      acpAgentRuntime(runtime, acpDescriptor, {
        accessCheck,
        fallbackOnModelMismatch: true,
        resolveCliEnv: options.resolveCliEnv,
      });
  }
  const jsonDescriptor = jsonCli(provider);
  return jsonDescriptor
    ? (runtime) =>
        jsonCliAgentRuntime(runtime, jsonDescriptor, {
          accessCheck,
          fallbackOnModelMismatch: true,
          resolveCliEnv: options.resolveCliEnv,
        })
    : undefined;
}
