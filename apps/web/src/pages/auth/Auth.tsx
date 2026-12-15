import { INVITE_SIGNUP_HEADER, signInProviders } from "@designpod/contracts";
import {
  credentialIssue,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  signupRequiresEmailVerification,
  suggestEmailCorrection,
} from "@designpod/core";
import { Button, Input, InputOTP, InputOTPGroup, InputOTPSlot, Label } from "@designpod/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { ChevronLeft, Lock, Mail, User } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { PasskeySignIn, usePasskeySignIn } from "../../components/account/PasskeySignIn";
import { SocialSignInButtons } from "../../components/account/SocialSignInButtons";
import { authClient } from "../../lib/auth/auth";
import type { AuthCapabilities } from "../../lib/auth/auth-capabilities";
import { fetchAuthCapabilities } from "../../lib/auth/auth-capabilities";
import { newAccountDestination, signInNext } from "../../lib/auth/sign-in-next";
import { holdSsoAutoStart, ssoAutoStartAllowed } from "../../lib/auth/sso-auto-start";
import { runSsoFlow } from "../../lib/auth/sso-flow";
import { desktopBridge } from "../../lib/platform/desktop";
import { clearSpaceSelection } from "../../lib/query/rpc";
import { authErrorText, credentialIssueText } from "../../lib/query/user-error";
import { OnboardingSplitCard } from "../onboarding/OnboardingSplitCard";

type AuthMode = "in" | "up" | "forgot";

const fieldClass =
  "h-11 w-full rounded-[12px] border border-border bg-card pl-10 pr-4 text-body leading-[21px] text-foreground placeholder:text-faint-foreground transition-colors focus:border-primary focus:bg-card focus:ring-0";
const CODE_LENGTH = 6;
export const submitClass =
  "h-11 w-full rounded-full bg-primary text-body font-semibold text-primary-foreground transition-colors hover:bg-primary/90";

export function AuthPage({
  mode,
  at,
}: {
  mode: AuthMode;
  /** Where the form lives when another screen shows it in place of sign-in's own address. */
  at?: string;
}) {
  const { t } = useLingui();
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const chooserPath = at ?? (mode === "up" ? "/sign-up" : "/sign-in");
  const emailStep = location.pathname === `${chooserPath}/email`;
  const next = signInNext(searchParams.get("next"));
  // Switching between sign-in and sign-up keeps where the person was going; a form shown in place
  // of sign-in also keeps the rest of its own address, such as a page app's Space.
  const kept = new URLSearchParams(at ? searchParams : undefined);
  kept.delete("error");
  if (next) kept.set("next", next);
  const nextQuery = kept.toString() ? `?${kept}` : "";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [emailBlurred, setEmailBlurred] = useState(false);
  const [warnedEmail, setWarnedEmail] = useState<string | null>(null);
  const emailSuggestion = mode === "up" ? suggestEmailCorrection(email) : null;
  const [error, setError] = useState<string | null>(() => {
    const code = searchParams.get("error");
    if (!code) return null;
    return authErrorText({ code }, t`Could not continue`);
  });
  const [pending, setPending] = useState(false);
  const entering = useRef(false);
  const passkey = usePasskeySignIn({ onSignedIn: enterApp, onError: setError });
  const [resetSent, setResetSent] = useState(false);
  // Signup triggers a session refresh that remounts the anonymous auth page.
  const sent = resetSent || searchParams.get("verify") === "email";
  const [reset, setReset] = useState<AuthCapabilities | null>(null);
  const showAccountSwitch = mode !== "in" || reset?.registrationOpen !== false;
  const [capabilityError, setCapabilityError] = useState(false);
  const [capabilityAttempt, setCapabilityAttempt] = useState(0);
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState("");
  const useCode = Boolean(reset?.passwordAuth && reset.emailCode) && mode !== "forgot";
  // A blank password asks for an emailed code, so code-only accounts need no toggle.
  const codeMode = useCode && !password;
  const codeStep = useCode && codeSent;
  const providers = reset ? signInProviders(reset) : [];
  const chooser = Boolean(
    reset?.passwordAuth && providers.length > 0 && !emailStep && mode !== "forgot" && !codeStep,
  );
  // The chooser and the email step share a card. A server with no providers keeps today's form.
  const presented = Boolean(
    reset?.passwordAuth && providers.length > 0 && mode !== "forgot" && !sent && !codeStep,
  );
  const passwordFieldId = mode === "in" ? "current-password" : "new-password";
  const title =
    sent || codeStep ? (
      <Trans>Check your email</Trans>
    ) : mode === "in" ? (
      t`Welcome back`
    ) : mode === "up" ? (
      t`Welcome to DesignPod`
    ) : (
      t`Reset password`
    );

  const subtitle =
    sent || codeStep
      ? t`Enter the verification code sent to your email to continue`
      : mode === "in"
        ? t`Sign in to your local DesignPod account to continue creating`
        : mode === "up"
          ? t`Create a local account to manage your workspace on this Mac, with all assets and keys kept locally`
          : t`Enter the email address you used to register to reset your password`;

  useEffect(() => {
    setReset(null);
    setCapabilityError(false);
    let active = true;
    void fetchAuthCapabilities(next)
      .then((capabilities) => {
        if (active) setReset(capabilities);
      })
      .catch(() => {
        if (active) setCapabilityError(true);
      });
    return () => {
      // Do not abort on unmount: a guard redirect that bounces through this
      // page only mounts it for a render or two, and the cancelled fetch then
      // surfaces as a failed request. `active` drops the result; the request
      // keeps its own time bound.
      active = false;
    };
  }, [mode, next, capabilityAttempt]);

  // A server whose only way in is one provider starts it at once, on sign-up too since a first
  // visit lands there, but never after the provider sent back an error. Desktop keeps the click,
  // as its sign-in opens a window.
  const onlyProvider =
    (mode === "in" || (mode === "up" && reset?.registrationOpen !== false)) &&
    reset &&
    !reset.passwordAuth &&
    providers.length === 1 &&
    (!reset.sso || reset.sso.availability === "available") &&
    !searchParams.has("error") &&
    !desktopBridge()
      ? providers[0]?.id
      : undefined;
  useEffect(() => {
    // The hold also keeps this from starting twice; when it cannot be saved, nothing starts.
    if (onlyProvider && ssoAutoStartAllowed() && holdSsoAutoStart()) {
      void signInWithProvider(onlyProvider);
    }
  }, [onlyProvider]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!reset?.passwordAuth) return;
    if (codeStep) {
      // An unfinished code would spend one of the code's three attempts.
      if (code.length === CODE_LENGTH) await verifyCode(code);
      return;
    }
    const issue = credentialIssue({
      email,
      password: mode === "forgot" || codeMode ? undefined : password,
    });
    if (issue) {
      setError(credentialIssueText(issue));
      return;
    }
    if (emailSuggestion && warnedEmail !== email) {
      setWarnedEmail(email);
      setEmailBlurred(true);
      return;
    }
    setPending(true);
    setError(null);
    try {
      if (mode === "forgot") {
        if (!reset?.passwordReset || !reset.resetUrl) {
          setError(t`Password recovery is not configured for this server`);
          return;
        }
        const result = await authClient.requestPasswordReset({
          email: email.trim(),
          redirectTo: reset.resetUrl,
        });
        if (result.error) {
          setError(authErrorText(result.error, t`Could not send reset email`));
          return;
        }
        setResetSent(true);
        return;
      }
      const trimmedEmail = email.trim();
      const inviteFetchOptions = next ? { headers: { [INVITE_SIGNUP_HEADER]: next } } : undefined;
      if (codeMode) {
        const request = await authClient.emailOtp.sendVerificationOtp({
          email: trimmedEmail,
          type: "sign-in",
          fetchOptions: inviteFetchOptions,
        });
        if (request.error) {
          setError(authErrorText(request.error, t`Could not continue`));
          return;
        }
        setCode("");
        setCodeSent(true);
        return;
      }
      const result =
        mode === "up"
          ? await authClient.signUp.email({
              email: trimmedEmail,
              password,
              name: name || trimmedEmail.split("@")[0] || "User",
              fetchOptions: inviteFetchOptions,
            })
          : await authClient.signIn.email({ email: trimmedEmail, password });
      if (result.error) {
        setError(authErrorText(result.error, t`Could not continue`));
        return;
      }
      if (mode === "up" && signupRequiresEmailVerification(result.data)) {
        setSearchParams({ verify: "email", ...(next ? { next } : {}) });
        return;
      }
      enterApp();
    } catch {
      setError(t`Could not reach the server`);
    } finally {
      if (!entering.current) setPending(false);
    }
  }

  async function verifyCode(otp: string) {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const trimmedEmail = email.trim();
      const result = await authClient.signIn.emailOtp({
        email: trimmedEmail,
        otp,
        // Only used when this creates the account.
        name: mode === "up" ? name || trimmedEmail.split("@")[0] || "User" : undefined,
        fetchOptions: next ? { headers: { [INVITE_SIGNUP_HEADER]: next } } : undefined,
      });
      if (result.error) {
        setError(authErrorText(result.error, t`Could not continue`));
        setCode("");
        return;
      }
      enterApp();
    } catch {
      setError(t`Could not reach the server`);
    } finally {
      if (!entering.current) setPending(false);
    }
  }

  function enterApp() {
    clearSpaceSelection();
    // The routes move a signed-in user on once the session refetch lands. Navigating
    // first beats it, so the guards bounce through sign-in and the shell.
    entering.current = true;
    setPending(true);
  }

  async function signInAsDemo(account: { email: string; password: string }) {
    setPending(true);
    setError(null);
    try {
      const result = await authClient.signIn.email(account);
      if (result.error) {
        setError(authErrorText(result.error, t`Could not continue`));
        return;
      }
      // Sign-up sends a signed-in user to new-account onboarding; the demo account already exists.
      if (mode === "up") navigate(`/sign-in${nextQuery}`, { replace: true });
      enterApp();
    } catch {
      setError(t`Could not reach the server`);
    } finally {
      if (!entering.current) setPending(false);
    }
  }

  function leaveCodeStep() {
    setCodeSent(false);
    setCode("");
    setError(null);
  }

  async function signInWithProvider(provider: string) {
    setError(null);
    try {
      const result = await runSsoFlow(
        (disableRedirect, callbackURL) =>
          authClient.signIn.social({
            disableRedirect,
            provider,
            newUserCallbackURL: callbackURL(newAccountDestination(next)),
            callbackURL: callbackURL(next ?? "/app"),
            errorCallbackURL: callbackURL(at ? `${at}${nextQuery}` : "/sign-in"),
          }),
        ["/app", "/onboarding", "/integrations/setup", "/sign-in", ...(next ? [next] : [])],
      );
      if (result.error) setError(authErrorText(result.error, t`Could not continue`));
    } catch {
      setError(t`Could not continue`);
    }
  }

  if (!sent && !reset && !capabilityError) {
    return <div className="h-full bg-background" />;
  }
  if (!sent && mode === "up" && reset?.registrationOpen === false) {
    return <Navigate to={`/sign-in${nextQuery}`} replace />;
  }

  return (
    <AuthFrame
      onSubmit={submit}
      title={title}
      subtitle={subtitle}
      surface={presented}
      leading={
        presented && emailStep ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-muted-foreground hover:text-foreground"
            onClick={() => {
              setError(null);
              if (location.state?.authChooser) navigate(-1);
              else navigate(`${chooserPath}${nextQuery}`, { replace: true });
            }}
          >
            <ChevronLeft />
            <Trans>Back</Trans>
          </Button>
        ) : null
      }
    >
      {sent ? (
        <div className="w-full text-center">
          <Link to={`/sign-in${nextQuery}`} className="font-medium text-foreground">
            <Trans>Back to sign in</Trans>
          </Link>
        </div>
      ) : (
        <>
          {capabilityError ? (
            <div role="alert" className="w-full text-center">
              <p>
                <Trans>Could not load sign-in options</Trans>
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCapabilityAttempt((attempt) => attempt + 1)}
              >
                <Trans>Retry</Trans>
              </Button>
            </div>
          ) : null}
          {!reset?.passwordAuth && mode !== "forgot" ? (
            <SocialSignInButtons
              providers={providers}
              disabled={pending}
              onPress={(providerId) => void signInWithProvider(providerId)}
            />
          ) : null}
          {error && !reset?.passwordAuth ? (
            <p
              role="alert"
              className="mx-auto mt-4 w-full max-w-sm text-center text-body-sm text-destructive"
            >
              {error}
            </p>
          ) : null}
          {chooser ? (
            <>
              <SocialSignInButtons
                providers={providers}
                disabled={pending || passkey.pending}
                onPress={(providerId) => void signInWithProvider(providerId)}
                onEmail={() => {
                  setError(null);
                  navigate(`${chooserPath}/email${nextQuery}`, { state: { authChooser: true } });
                }}
                onPasskey={mode === "in" && passkey.supported ? passkey.start : undefined}
              />
              {error ? (
                <p
                  role="alert"
                  className="mx-auto mt-4 w-full max-w-sm text-center text-body-sm text-destructive"
                >
                  {error}
                </p>
              ) : null}
              {showAccountSwitch ? (
                <p className="mt-8 text-center text-muted-foreground">
                  {mode === "in" ? (
                    <>
                      <Trans>Don’t have an account?</Trans>{" "}
                      <Link to={`/sign-up${nextQuery}`} className="font-medium text-foreground">
                        <Trans>Sign up</Trans>
                      </Link>
                    </>
                  ) : (
                    <>
                      <Trans>Already have an account?</Trans>{" "}
                      <Link to={`/sign-in${nextQuery}`} className="font-medium text-foreground">
                        <Trans>Sign in</Trans>
                      </Link>
                    </>
                  )}
                </p>
              ) : null}
            </>
          ) : null}
          {reset?.passwordAuth && !chooser ? (
            <div className="flex w-full flex-col gap-3">
              {mode === "up" && !codeStep ? (
                <div className="flex w-full flex-col gap-1">
                  <Label
                    htmlFor="name"
                    className="text-label leading-[16px] font-medium text-muted-foreground"
                  >
                    {t`Your name`}
                  </Label>
                  <div className="relative flex items-center">
                    <User
                      aria-hidden="true"
                      className="pointer-events-none absolute left-3.5 z-10 size-[18px] text-faint-foreground"
                    />
                    <Input
                      id="name"
                      name="name"
                      autoComplete="name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder={t`Enter your name`}
                      size="xl"
                      className={fieldClass}
                    />
                  </div>
                </div>
              ) : null}
              {codeStep ? (
                <div className="flex w-full justify-center py-2">
                  <InputOTP
                    aria-label={t({ message: "Code", context: "email sign-in" })}
                    maxLength={CODE_LENGTH}
                    pattern={"^\\d+$"}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    value={code}
                    onChange={setCode}
                    onComplete={(value: string) => void verifyCode(value)}
                  >
                    <InputOTPGroup>
                      {[0, 1, 2, 3, 4, 5].map((index) => (
                        <InputOTPSlot
                          key={index}
                          index={index}
                          className="size-12 text-heading3 first:rounded-l-xl last:rounded-r-xl"
                        />
                      ))}
                    </InputOTPGroup>
                  </InputOTP>
                </div>
              ) : (
                <div className="flex w-full flex-col gap-1">
                  <Label
                    htmlFor="email"
                    className="text-label leading-[16px] font-medium text-muted-foreground"
                  >
                    {t`Email`}
                  </Label>
                  <div className="relative flex items-center">
                    <Mail
                      aria-hidden="true"
                      className="pointer-events-none absolute left-3.5 z-10 size-[18px] text-faint-foreground"
                    />
                    <Input
                      id="email"
                      name="email"
                      autoComplete={mode === "in" ? "username webauthn" : "username"}
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        setEmailBlurred(false);
                      }}
                      onBlur={() => setEmailBlurred(true)}
                      placeholder="name@designpod.local"
                      type="email"
                      required
                      size="xl"
                      className={fieldClass}
                    />
                  </div>
                  {emailSuggestion && emailBlurred ? (
                    <p role="status" className="mt-1 text-xs text-warning">
                      <Trans>
                        Did you mean{" "}
                        <button
                          type="button"
                          className="font-medium underline"
                          onClick={() => setEmail(emailSuggestion)}
                        >
                          {emailSuggestion}
                        </button>
                        ?
                      </Trans>
                    </p>
                  ) : null}
                </div>
              )}
              {mode !== "forgot" && !codeStep ? (
                <div className="flex w-full flex-col gap-1">
                  <Label
                    htmlFor={passwordFieldId}
                    className="text-label leading-[16px] font-medium text-muted-foreground"
                  >
                    {t`Password`}
                  </Label>
                  <div className="relative flex items-center">
                    <Lock
                      aria-hidden="true"
                      className="pointer-events-none absolute left-3.5 z-10 size-[18px] text-faint-foreground"
                    />
                    <Input
                      id={passwordFieldId}
                      name="password"
                      autoComplete={mode === "in" ? "current-password" : "new-password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={mode === "up" ? t`At least 8 characters` : t`Enter password`}
                      type="password"
                      required={!useCode}
                      minLength={mode === "up" ? MIN_PASSWORD_LENGTH : undefined}
                      maxLength={MAX_PASSWORD_LENGTH}
                      size="xl"
                      className={fieldClass}
                    />
                  </div>
                  {mode === "in" && reset?.passwordReset ? (
                    <div className="mt-1 text-right text-xs">
                      <Link
                        to={`/forgot-password${next ? `?next=${encodeURIComponent(next)}` : ""}`}
                        className="font-medium text-muted-foreground hover:text-foreground"
                      >
                        <Trans>Forgot password?</Trans>
                      </Link>
                    </div>
                  ) : null}
                </div>
              ) : null}
              {error ? (
                <p role="alert" className="w-full text-xs text-destructive">
                  {error}
                </p>
              ) : null}
              <div className="flex flex-col gap-2 pt-2">
                <Button
                  type="submit"
                  size="xl"
                  disabled={pending || (codeStep && code.length < CODE_LENGTH)}
                  className={submitClass}
                >
                  {pending
                    ? t`Working…`
                    : codeMode
                      ? t`Continue`
                      : mode === "in"
                        ? t`Sign in`
                        : mode === "forgot"
                          ? t`Send reset link`
                          : t`Next`}
                </Button>
                {mode === "in" && !codeStep ? (
                  <PasskeySignIn
                    autoFillOnly={presented}
                    disabled={pending}
                    className={submitClass}
                    onSignedIn={enterApp}
                    onError={setError}
                  />
                ) : null}
                {reset?.demoAccount && mode !== "forgot" && !codeStep ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="xl"
                    disabled={pending}
                    className="h-11 w-full rounded-full"
                    onClick={() => reset.demoAccount && void signInAsDemo(reset.demoAccount)}
                  >
                    <Trans>Sign in with demo account</Trans>
                  </Button>
                ) : null}
                {codeStep ? (
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    disabled={pending}
                    className="mt-1 text-muted-foreground"
                    onClick={leaveCodeStep}
                  >
                    <Trans>Back</Trans>
                  </Button>
                ) : null}
                {!codeStep && showAccountSwitch ? (
                  mode === "in" ? (
                    <Link
                      to={`/sign-up${presented ? "/email" : ""}${nextQuery}`}
                      replace={presented}
                      state={location.state}
                      className="inline-flex h-11 w-full items-center justify-center rounded-full border border-border bg-card text-body font-semibold text-foreground transition-colors hover:bg-secondary"
                    >
                      {t`No account yet? Create a local account`}
                    </Link>
                  ) : mode === "up" ? (
                    <Link
                      to={`/sign-in${presented ? "/email" : ""}${nextQuery}`}
                      replace={presented}
                      state={location.state}
                      className="inline-flex h-11 w-full items-center justify-center rounded-full border border-border bg-card text-body font-semibold text-foreground transition-colors hover:bg-secondary"
                    >
                      {t`Already have a local account? Sign in`}
                    </Link>
                  ) : (
                    <Link
                      to={`/sign-in${nextQuery}`}
                      className="inline-flex h-11 w-full items-center justify-center rounded-full border border-border bg-card text-body font-semibold text-foreground transition-colors hover:bg-secondary"
                    >
                      {t`Back to sign in`}
                    </Link>
                  )
                ) : null}
              </div>
            </div>
          ) : null}
        </>
      )}
    </AuthFrame>
  );
}

export function PasswordResetPage() {
  const { t } = useLingui();
  const [params] = useSearchParams();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState<string | null>(
    params.get("error") || !params.get("token") ? t`This reset link is invalid or expired` : null,
  );

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const token = params.get("token");
    if (!token) return;
    if (password !== confirmation) {
      setError(t`Passwords do not match`);
      return;
    }
    setPending(true);
    setError(null);
    try {
      const result = await authClient.resetPassword({ newPassword: password, token });
      if (result.error) {
        setError(authErrorText(result.error, t`Could not reset password`));
        return;
      }
      setComplete(true);
    } catch {
      setError(t`Could not reach the server`);
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthFrame onSubmit={submit} title={<Trans>Choose a new password</Trans>}>
      {complete ? (
        <div role="status" className="w-full text-center">
          <p className="text-heading3">
            <Trans>Password updated</Trans>
          </p>
          <Link to="/sign-in" className="mt-6 inline-block font-medium">
            <Trans>Sign in</Trans>
          </Link>
        </div>
      ) : (
        <>
          <PasswordField
            id="new-password"
            label={t`New password`}
            value={password}
            onChange={setPassword}
          />
          <PasswordField
            id="confirm-password"
            label={t`Confirm password`}
            value={confirmation}
            onChange={setConfirmation}
            className="mt-4"
          />
          {error ? (
            <p role="alert" className="mt-3 w-full text-body text-destructive">
              {error}
            </p>
          ) : null}
          <Button
            type="submit"
            size="xl"
            disabled={pending || !params.get("token")}
            className={submitClass}
          >
            {pending ? <Trans>Working…</Trans> : <Trans>Reset password</Trans>}
          </Button>
          <Link to="/sign-in" className="mt-6 font-medium">
            <Trans>Back to sign in</Trans>
          </Link>
        </>
      )}
    </AuthFrame>
  );
}

export function AuthFrame({
  title,
  subtitle,
  leading,
  onSubmit,
  children,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  surface?: boolean;
  leading?: React.ReactNode;
  onSubmit: (event: React.FormEvent) => void;
  children: React.ReactNode;
}) {
  return (
    <OnboardingSplitCard
      artwork="studio"
      surface="auth"
      panelClassName="flex flex-col justify-center bg-card px-6 py-8 md:col-span-7 md:px-12"
    >
      {leading ? <div className="mb-4">{leading}</div> : null}
      <form onSubmit={onSubmit} className="mx-auto flex w-full max-w-sm flex-col gap-6">
        <div className="flex flex-col gap-1">
          <h1
            aria-live="polite"
            className="text-[34px] leading-[40px] font-semibold tracking-[-0.68px] text-foreground"
          >
            {title}
          </h1>
          {subtitle ? (
            <p className="text-label leading-[18px] text-muted-foreground">{subtitle}</p>
          ) : null}
        </div>
        {children}
      </form>
    </OnboardingSplitCard>
  );
}

function PasswordField({
  id,
  label,
  value,
  onChange,
  className = "",
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  return (
    <div className={`w-full ${className}`}>
      <Label htmlFor={id} className="mb-1.5 block text-xs font-medium text-foreground">
        {label}
      </Label>
      <div className="relative">
        <Lock
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          id={id}
          name={id}
          autoComplete="new-password"
          type="password"
          required
          minLength={MIN_PASSWORD_LENGTH}
          maxLength={MAX_PASSWORD_LENGTH}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          size="xl"
          className={fieldClass}
        />
      </div>
    </div>
  );
}
