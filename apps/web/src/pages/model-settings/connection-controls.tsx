import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Disclosure, Input, Label, OptionSelect, Switch } from "@opendesignbot/ui-web";
import { useEffect, useState } from "react";
import { SubscriptionSignInSteps } from "../../components/models/SubscriptionSignInSteps";
import { CompatibleKeyField } from "./compatible-key-field";

import type { ModelSettingsState } from "./use-model-settings";

export function ConnectionControls({
  acceptsKey,
  accountId,
  apiKey,
  beginSelectedSubscriptionSignIn,
  busy,
  cancelOAuthAttempt,
  routingReady,
  codeCopied,
  connectKey,
  copyOAuthCode,
  reportSignInStep,
  credential,
  gatewayId,
  projectId,
  region,
  resourceName,
  needsRouting,
  needsGateway,
  needsProject,
  needsResourceName,
  modelId,
  modelsForProvider,
  setModelId,
  setThinkingLevel,
  isOpenAiCompatible,
  oauth,
  oauthPending,
  pasteCode,
  pending,
  selected,
  selectionRevisionRef,
  setAccountId,
  setGatewayId,
  setProjectId,
  setRegion,
  setResourceName,
  setPasteCode,
  setZeroDataRetention,
  submitOAuthCode,
  subscriptionSignIn,
  updateApiKey,
  zeroDataRetention,
  preferredAuthMode,
}: Pick<
  ModelSettingsState,
  | "acceptsKey"
  | "accountId"
  | "apiKey"
  | "beginSelectedSubscriptionSignIn"
  | "busy"
  | "cancelOAuthAttempt"
  | "routingReady"
  | "codeCopied"
  | "connectKey"
  | "copyOAuthCode"
  | "reportSignInStep"
  | "credential"
  | "gatewayId"
  | "projectId"
  | "region"
  | "resourceName"
  | "needsRouting"
  | "needsGateway"
  | "needsProject"
  | "needsResourceName"
  | "modelId"
  | "modelsForProvider"
  | "setModelId"
  | "setThinkingLevel"
  | "isOpenAiCompatible"
  | "oauth"
  | "oauthPending"
  | "pasteCode"
  | "pending"
  | "selected"
  | "selectionRevisionRef"
  | "setAccountId"
  | "setGatewayId"
  | "setProjectId"
  | "setRegion"
  | "setResourceName"
  | "setPasteCode"
  | "setZeroDataRetention"
  | "submitOAuthCode"
  | "subscriptionSignIn"
  | "updateApiKey"
  | "zeroDataRetention"
> & { preferredAuthMode?: "subscription" | "api" }) {
  const { t } = useLingui();
  const showSubscription =
    subscriptionSignIn &&
    (credential?.authKind !== "oauth" || credential.reconnectRequired) &&
    preferredAuthMode !== "api";
  const showApiKeyControls = acceptsKey && preferredAuthMode !== "subscription";
  // Signed in with a subscription, a key is an alternative, so it stays folded until asked for.
  const [keyShownFor, setKeyShownFor] = useState<string | null>(null);
  const keyFolded =
    subscriptionSignIn &&
    preferredAuthMode !== "api" &&
    credential?.authKind === "oauth" &&
    keyShownFor !== (selected?.provider ?? null);
  // Opening the fold swaps the summary for the form, so focus moves to the key field.
  useEffect(() => {
    if (keyShownFor) document.getElementById("model-api-key")?.focus();
  }, [keyShownFor]);
  return !isOpenAiCompatible ? (
    <>
      {showSubscription ? (
        <div className="mt-5 first:mt-0">
          <SubscriptionSignInSteps
            oauth={oauth}
            setup={selected?.signInSetup}
            startLabel={
              credential?.authKind === "oauth" ? (
                <Trans>Sign in again</Trans>
              ) : (
                (selected?.oauthLabel ?? t`Sign in`)
              )
            }
            starting={oauthPending}
            disabled={busy}
            onStart={() => beginSelectedSubscriptionSignIn()}
            onRestart={() => {
              cancelOAuthAttempt("replaced");
              beginSelectedSubscriptionSignIn();
            }}
            codeCopied={codeCopied}
            onCopyCode={copyOAuthCode}
            pasteCode={pasteCode}
            onPasteCodeChange={setPasteCode}
            onSubmitCode={() => void submitOAuthCode()}
            onPageOpened={() => reportSignInStep("page_opened")}
          />
        </div>
      ) : null}

      {showApiKeyControls && keyFolded ? (
        // Only the summary shows here; opening it swaps in the key form below.
        <Disclosure
          className="mt-5 text-body-sm leading-[1.5] text-muted-foreground"
          open={false}
          onOpenChange={() => setKeyShownFor(selected?.provider ?? null)}
          summary={<Trans>Or paste an API key</Trans>}
        >
          {null}
        </Disclosure>
      ) : showApiKeyControls ? (
        <div className="mt-5 first:mt-0">
          {needsRouting ? (
            <>
              <label className="block text-body text-muted-foreground" htmlFor="model-account-id">
                {needsResourceName ? (
                  <Trans>Azure resource or URL</Trans>
                ) : needsProject ? (
                  <Trans>Project ID</Trans>
                ) : (
                  <Trans>Account ID</Trans>
                )}
                <Input
                  id="model-account-id"
                  value={needsResourceName ? resourceName : needsProject ? projectId : accountId}
                  placeholder={
                    needsResourceName
                      ? t`my-resource or https://my-resource.openai.azure.com`
                      : undefined
                  }
                  onChange={(event) =>
                    (needsResourceName
                      ? setResourceName
                      : needsProject
                        ? setProjectId
                        : setAccountId)(event.target.value)
                  }
                  autoComplete="off"
                  spellCheck={false}
                  size="lg"
                  className="mt-2 text-foreground"
                />
              </label>
              {needsGateway || needsProject ? (
                <label
                  className="mt-4 block text-body text-muted-foreground"
                  htmlFor="model-gateway-id"
                >
                  {needsProject ? <Trans>Region</Trans> : <Trans>Gateway ID</Trans>}
                  <Input
                    id="model-gateway-id"
                    value={needsProject ? region : gatewayId}
                    onChange={(event) =>
                      (needsProject ? setRegion : setGatewayId)(event.target.value)
                    }
                    autoComplete="off"
                    spellCheck={false}
                    size="lg"
                    className="mt-2 text-foreground"
                  />
                </label>
              ) : null}
            </>
          ) : null}
          {showApiKeyControls ? (
            <label
              className={`block text-body text-muted-foreground ${needsRouting ? "mt-4" : ""}`}
              htmlFor="model-api-key"
            >
              {credential?.hasKey ? (
                <Trans>Replace API key</Trans>
              ) : showSubscription ? (
                <Trans>Or paste an API key</Trans>
              ) : (
                <Trans>API key</Trans>
              )}
              <Input
                id="model-api-key"
                value={apiKey}
                onChange={(event) => updateApiKey(event.target.value)}
                placeholder={credential?.hasKey ? t`Paste a replacement key` : "sk-…"}
                type="password"
                autoComplete="new-password"
                size="lg"
                className="mt-2 text-foreground"
              />
            </label>
          ) : null}
          {!credential && showApiKeyControls && modelsForProvider.length ? (
            <label
              className="mt-4 block text-body text-muted-foreground"
              htmlFor="connection-model"
            >
              <Trans>Model</Trans>
              <OptionSelect
                id="connection-model"
                aria-label={t`Model`}
                options={modelsForProvider.map((entry) => ({
                  value: entry.id,
                  label: entry.label,
                }))}
                value={modelId}
                onValueChange={(value) => {
                  selectionRevisionRef.current += 1;
                  setModelId(value);
                  setThinkingLevel(null);
                }}
                disabled={busy}
                size="lg"
                className="mt-2 text-foreground"
              />
            </label>
          ) : null}
          {selected?.dataRetentionControl ? (
            <div className="mt-4 flex items-center justify-between gap-3">
              <Label htmlFor="model-zero-data-retention" className="text-body font-normal">
                <Trans>Zero data retention</Trans>
              </Label>
              <Switch
                id="model-zero-data-retention"
                checked={zeroDataRetention}
                disabled={busy}
                onCheckedChange={setZeroDataRetention}
              />
            </div>
          ) : null}
          <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-border/50 pt-4">
            <Button
              type="button"
              variant="default"
              size="sm"
              className="h-9 rounded-full px-5 font-semibold"
              disabled={busy || !routingReady || apiKey.trim().length < 8}
              onClick={() => void connectKey()}
            >
              {pending === "connect" ? (
                <Trans>Saving…</Trans>
              ) : credential?.hasKey ? (
                <Trans>Replace API key</Trans>
              ) : (
                <Trans>Connect API key</Trans>
              )}
            </Button>
          </div>
        </div>
      ) : null}

      {selected?.auth === "oauth" && !subscriptionSignIn ? (
        <p className="mt-5 text-body-sm leading-[1.5] text-muted-foreground first:mt-0">
          <Trans>
            This subscription sign-in is not available in Open DesignBot yet. Use a deployment
            credential or choose another provider.
          </Trans>
        </p>
      ) : null}
    </>
  ) : null;
}

export function CompatibleKeyInput({
  apiKey,
  credential,
  compatibleKeyRequired,
  updateApiKey,
}: Pick<ModelSettingsState, "apiKey" | "credential" | "compatibleKeyRequired" | "updateApiKey">) {
  const { t } = useLingui();
  return (
    <div className="block">
      <CompatibleKeyField
        keyRequired={compatibleKeyRequired}
        className={
          compatibleKeyRequired
            ? "block text-body-sm font-medium text-foreground"
            : "rounded-2xl border border-border/60 bg-muted/25 px-3.5 py-2.5 text-body-sm text-muted-foreground"
        }
      >
        <Input
          aria-label={t`API key`}
          value={apiKey}
          onChange={(event) => updateApiKey(event.target.value)}
          required={compatibleKeyRequired}
          placeholder={
            credential?.hasKey
              ? t`Paste a replacement key`
              : compatibleKeyRequired
                ? undefined
                : t`Optional`
          }
          type="password"
          autoComplete="new-password"
          size="lg"
          className="mt-1.5 text-foreground"
        />
      </CompatibleKeyField>
    </div>
  );
}
