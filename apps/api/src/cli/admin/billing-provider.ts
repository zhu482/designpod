import type { BillingProvider } from "@opendesignbot/adapter-kit";
import { StripeBillingProvider, stripeBillingConfigFromEnv } from "@opendesignbot/adapters";
import type { AppEnv } from "../../env.js";

export function adminBillingProvider(env: AppEnv): BillingProvider | undefined {
  const config = stripeBillingConfigFromEnv(env);
  return config ? new StripeBillingProvider(config) : undefined;
}
