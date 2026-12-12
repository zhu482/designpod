import { useLingui } from "@lingui/react/macro";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useSignOut } from "../../lib/auth/sign-out";
import { linkedPlanSearch } from "../../lib/billing/plan-selection";
import type { ModelCatalogEntry } from "../../lib/models/model-auth";
import { rpc } from "../../lib/query/rpc";
import { errorText } from "../../lib/query/user-error";
import { AppsStep } from "./apps-step";
import { FirstBotRetry } from "./first-bot";
import { ModelStep } from "./model-step";
import { OnboardingLoadingSplash, OnboardingSplitCard } from "./OnboardingSplitCard";
import { PermissionStep } from "./permission-step";
import { useOnboardingModel } from "./use-onboarding-model";

type OnboardingStepName = "model" | "permission" | "apps" | "bot";

export function OnboardingPage() {
  const { t } = useLingui();
  const navigate = useNavigate();
  const { search } = useLocation();
  const currentSearch = useRef(search);
  // Step reads can finish after the user dismisses the plans dialog.
  useLayoutEffect(() => {
    currentSearch.current = search;
  }, [search]);
  const fieldId = useId();
  const { step: routeStep } = useParams();
  const linkedStep =
    routeStep === "model" || routeStep === "permission" || routeStep === "apps"
      ? routeStep
      : undefined;
  const [creatingBot, setCreatingBot] = useState(false);
  const step = creatingBot ? "bot" : (linkedStep ?? "loading");
  const [billingEnabled, setBillingEnabled] = useState(false);
  const [catalog, setCatalog] = useState<ModelCatalogEntry[]>([]);
  const model = useOnboardingModel({
    catalog,
    billingEnabled,
    onConnected: () => goTo("permission"),
  });
  const { error, modelProbe, setError } = model;
  const createStartedRef = useRef(false);
  const { logOut } = useSignOut("/sign-in", setError);

  useEffect(() => {
    const leaving = new AbortController();
    const { signal } = leaving;
    void Promise.all([
      rpc.me(undefined, { signal }),
      rpc.models.list(undefined, { signal }).catch(() => []),
    ])
      .then(([me, models]) => {
        if (signal.aborted) return;
        setBillingEnabled(me.billingEnabled);
        setCatalog(models);
        if (!linkedStep) {
          goTo(me.needsModel ? "model" : "bot");
        }
      })
      .catch(() => {
        if (signal.aborted) return;
        if (!linkedStep) goTo("bot");
      });
    return () => {
      leaving.abort();
      modelProbe.invalidate();
    };
  }, []);

  function goTo(next: OnboardingStepName) {
    if (next === "bot") setCreatingBot(true);
    else setCreatingBot(false);
    navigate(
      {
        pathname: next === "bot" ? "/onboarding" : `/onboarding/${next}`,
        search: linkedPlanSearch(currentSearch.current),
      },
      { replace: true },
    );
  }

  async function createFirstBot() {
    if (createStartedRef.current) return;
    createStartedRef.current = true;
    setError(null);
    try {
      // The server creates Chief even when no model is configured yet, so skipping
      // model setup lands cleanly in the workspace without bouncing back to onboarding.
      const { botId } = await rpc.onboarding.firstBot();
      navigate({
        pathname: botId ? `/app/${botId}` : "/app",
        search: linkedPlanSearch(currentSearch.current),
      });
    } catch (err) {
      createStartedRef.current = false;
      setError(errorText(err, t`Could not create your bot`));
    }
  }

  useEffect(() => {
    if (step !== "bot") return;
    void createFirstBot();
  }, [step]);

  if (step === "loading" || (step === "bot" && !error)) {
    return (
      <OnboardingLoadingSplash
        message={
          step === "bot"
            ? t`Entering your local creative studio…`
            : t`Starting local creative studio…`
        }
      />
    );
  }

  if (step === "model") {
    return (
      <ModelStep
        model={model}
        fieldId={fieldId}
        onSkip={() => goTo("permission")}
        onContinue={() => goTo("permission")}
        onBack={() => void logOut()}
      />
    );
  }

  if (step === "permission") {
    return (
      <PermissionStep
        onBack={() => goTo("model")}
        onSkip={() => goTo("apps")}
        onComplete={() => goTo("apps")}
      />
    );
  }

  if (step === "apps") {
    return (
      <AppsStep
        onBack={() => goTo("permission")}
        onSkip={() => goTo("bot")}
        onComplete={() => goTo("bot")}
      />
    );
  }

  return (
    <OnboardingSplitCard artwork="studio" surface="onboarding">
      <FirstBotRetry error={error} onRetry={() => void createFirstBot()} />
    </OnboardingSplitCard>
  );
}
