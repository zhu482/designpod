import "./zod-config";
import "./monitoring-bootstrap";
// Canonical CSS foundation layer MUST stay before `App` so base + Tailwind + canvas foundation precede CSS modules.
import "./styles-foundation";
import type { LoomToastDetail } from "@designpod/canvas-contracts";
import { DESIGNPOD_TOAST_EVENT } from "@designpod/canvas-contracts";
import { rememberSignupAttribution } from "@designpod/core/signup-attribution";
import {
  BotAvatarActivityProvider,
  humanizeUiError,
  Toaster,
  TooltipProvider,
  toast,
} from "@designpod/ui-web";
import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, useEffect, useLayoutEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, useLocation } from "react-router-dom";
import { App } from "./App";
import { DesktopUpdatesProvider } from "./components/DesktopUpdates";
import { I18nBootstrap } from "./components/I18nBootstrap";
import { webLogoAvatarActivity } from "./lib/bots/logo-avatar-activity";
import { applyUiDirection } from "./lib/locale/apply-ui-direction";
import { resolveUiLocale } from "./lib/locale/ui-locale";
import { clientUpdates } from "./lib/platform/client-update";
import { installInsecureContextPolyfills } from "./lib/platform/insecure-context-polyfills";
import { reportCaughtReactError } from "./lib/platform/monitoring";
import { markAfterPaint, markOnce } from "./lib/platform/performance";
import { installPreloadRecovery } from "./lib/platform/preload-recovery";
import { applyUiAppearance, watchSystemAppearance } from "./lib/preferences/ui-appearance";
import { queryClient } from "./lib/query/query";
import { registerServiceWorker } from "./pwa/register";
import { lockStandaloneZoom } from "./pwa/standalone";
// Host override layer MUST stay after `App` so host overrides beat canvas base and component CSS modules.
import "./pages/shell/loom/loom-host.css";

markOnce("rk:renderer:module-evaluated");
installInsecureContextPolyfills();
installPreloadRecovery();
clientUpdates().install();
registerServiceWorker();
lockStandaloneZoom();
applyUiDirection(resolveUiLocale());
applyUiAppearance();

function PerformanceProbe() {
  useLayoutEffect(() => {
    markOnce("rk:renderer:first-react-commit");
    markAfterPaint("rk:renderer:first-react-painted");
  }, []);
  return null;
}

/** A route change is a safe moment to move onto a newer deployment. */
function ClientUpdateOnNavigate() {
  const { pathname } = useLocation();
  const previous = useRef(pathname);
  useEffect(() => {
    if (pathname === previous.current) return;
    previous.current = pathname;
    clientUpdates().navigated();
  }, [pathname]);
  return null;
}

function SignupAttributionOnNavigate() {
  const { pathname, search } = useLocation();
  useLayoutEffect(() => {
    rememberSignupAttribution(window);
  }, [pathname, search]);
  return null;
}

function AppearanceSync() {
  useEffect(() => watchSystemAppearance(), []);
  return null;
}

/** Forwards cross-package canvas/sub-surface toast events into the single global L1 top toast. */
function LoomToastBridge() {
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<LoomToastDetail | undefined>).detail;
      if (!detail?.message) return;
      if (detail.tone === "error") {
        toast.error(humanizeUiError(detail.message));
      } else if (detail.tone === "warning") {
        toast.warning(detail.message);
      } else if (detail.tone === "info") {
        toast.info(detail.message);
      } else {
        toast.success(detail.message);
      }
    };
    window.addEventListener(DESIGNPOD_TOAST_EVENT, handler);
    return () => window.removeEventListener(DESIGNPOD_TOAST_EVENT, handler);
  }, []);
  return null;
}

createRoot(document.getElementById("root")!, { onCaughtError: reportCaughtReactError }).render(
  <StrictMode>
    <PerformanceProbe />
    <AppearanceSync />
    <I18nBootstrap>
      {/* Router state updates must not be transitions: under sustained urgent
          updates (SSE churn while a run streams) a pending navigation is
          preempted indefinitely — useSearchParams/useParams then keep serving
          the stale location, so deep links (?m=) and thread switches never
          land while the URL already moved. */}
      <BrowserRouter useTransitions={false}>
        <SignupAttributionOnNavigate />
        <ClientUpdateOnNavigate />
        <QueryClientProvider client={queryClient}>
          <DesktopUpdatesProvider>
            {/* Wait for a pause, so passing over icons does not flash their labels. */}
            <TooltipProvider delay={500}>
              <BotAvatarActivityProvider source={webLogoAvatarActivity}>
                <App />
              </BotAvatarActivityProvider>
            </TooltipProvider>
            <Toaster />
            <LoomToastBridge />
          </DesktopUpdatesProvider>
        </QueryClientProvider>
      </BrowserRouter>
    </I18nBootstrap>
  </StrictMode>,
);
