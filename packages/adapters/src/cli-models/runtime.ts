import type { AgentRuntime } from "@opendesignbot/adapter-kit";
import type { PrismaClient } from "@opendesignbot/db";
import type { RunRuntimeEnv } from "../runs/assembly/run-runtime.js";
import { personalCliAccessCheck } from "./personal-access.js";
import { localCliChatRuntime, personalCliRuntime } from "./personal-cli-runtime.js";

export function cliModelRuntime(
  env: Pick<RunRuntimeEnv, "defaultProvider" | "defaultModel" | "deploymentModelConfigured">,
  runtime: AgentRuntime,
  deps: {
    prisma: PrismaClient;
    billingEnabled?: boolean;
    enableLocalCliModels?: boolean;
    allowMultipleLocalAccounts?: boolean;
    resolveCliEnv?: (adapterProviderId: string) => Promise<Record<string, string>>;
    isProviderDisabled?: (adapterProviderId: string) => boolean;
  },
): AgentRuntime {
  const accessCheck = personalCliAccessCheck(deps);
  let resolved = runtime;
  if (env.deploymentModelConfigured) {
    const throughCli = personalCliRuntime(env.defaultProvider, env.defaultModel, accessCheck, {
      resolveCliEnv: deps.resolveCliEnv,
    });
    if (throughCli) resolved = throughCli(resolved);
  }
  return deps.enableLocalCliModels
    ? localCliChatRuntime(resolved, accessCheck, {
        resolveCliEnv: deps.resolveCliEnv,
        isProviderDisabled: deps.isProviderDisabled,
      })
    : resolved;
}
