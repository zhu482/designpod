import type { TransactionalEmailProvider } from "@designpod/adapter-kit";
import type { Auth } from "@designpod/auth";
import { publicSignInProviders } from "@designpod/auth";
import type { AuthCapabilities } from "@designpod/contracts";
import { INVITE_SIGNUP_HEADER } from "@designpod/contracts";
import type { Hono } from "hono";
import type { BillingService } from "../billing/billing.js";
import type { AppEnv } from "../env.js";
import { nativePasskeys } from "../http/app-association.js";

/** `GET /api/auth/capabilities`: the sign-in options this deployment offers. */
export function mountAuthCapabilities(
  app: Hono,
  {
    env,
    auth,
    email,
    billing,
  }: {
    env: AppEnv;
    auth: Auth;
    email: TransactionalEmailProvider | undefined;
    billing: BillingService | undefined;
  },
) {
  app.get("/api/auth/capabilities", async (c) => {
    let registrationOpen: boolean | undefined;
    if (env.desktopStackToken) {
      const inviteParam = c.req.query("invite");
      const headers = inviteParam
        ? (() => {
            const cloned = new Headers(c.req.raw.headers);
            cloned.set(INVITE_SIGNUP_HEADER, inviteParam);
            return cloned;
          })()
        : c.req.raw.headers;
      registrationOpen = await auth.registrationOpen(headers);
    }
    return c.json({
      sso: env.oidc
        ? { name: env.oidc.name, availability: auth.ssoAvailability() ?? "checking" }
        : null,
      providers: publicSignInProviders(env.social, env.oidc),
      passwordAuth: env.passwordAuth !== false,
      passwordReset: env.passwordAuth !== false && Boolean(email),
      resetUrl:
        env.passwordAuth !== false && email ? new URL("/reset-password", env.webOrigin).href : null,
      emailCode: auth.emailCodeSignIn,
      registrationOpen,
      billing: Boolean(billing),
      passkeyRpId: auth.passkeyRpId,
      nativePasskeys: nativePasskeys(env, auth.passkeyRpId),
      crispWebsiteId: billing ? (env.crispWebsiteId ?? null) : null,
      demoAccount: env.demoAccount ?? null,
    } satisfies AuthCapabilities);
  });
}
