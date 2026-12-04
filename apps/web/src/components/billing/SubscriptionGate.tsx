import type { BillingStatus } from "@opendesignbot/contracts";
import type { ReactNode } from "react";
import { createContext, useContext } from "react";

const BillingContext = createContext<{ status: BillingStatus | null; showPlans: () => void }>({
  status: null,
  showPlans: () => undefined,
});

/** Local-first open-source build: billing is disabled and status is always null. */
export function useBilling() {
  return useContext(BillingContext);
}

/** Local-first pass-through wrapper (no paywall, no external billing check). */
export function SubscriptionGate({
  children,
}: {
  children: ReactNode;
  fallback?: ReactNode;
}) {
  return (
    <BillingContext.Provider value={{ status: null, showPlans: () => undefined }}>
      {children}
    </BillingContext.Provider>
  );
}
