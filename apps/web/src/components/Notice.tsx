import { FailureStateCard } from "@opendesignbot/ui-web";
import { CircleCheck, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

const tones = {
  warning: {
    role: "status",
    Icon: TriangleAlert,
    iconBg: "bg-amber-500/12",
    icon: "text-amber-600 dark:text-amber-400",
  },
  success: {
    role: "status",
    Icon: CircleCheck,
    iconBg: "bg-emerald-500/12",
    icon: "text-emerald-600 dark:text-emerald-400",
  },
} as const;

/** Calm container notice: errors route into unified L3 FailureStateCard with zero glaring red boxes. */
export function Notice({
  tone,
  className = "",
  children,
}: {
  tone: "error" | keyof typeof tones;
  className?: string;
  children: ReactNode;
}) {
  if (tone === "error") {
    return (
      <FailureStateCard variant="bar" tone="error" className={className}>
        {children}
      </FailureStateCard>
    );
  }
  const { role, Icon, iconBg, icon } = tones[tone];
  return (
    <div
      role={role}
      className={`flex items-start gap-2.5 rounded-2xl border border-border/80 bg-card/95 px-3.5 py-2.5 text-body-sm text-foreground shadow-[0_6px_20px_rgba(20,21,24,0.05)] backdrop-blur-md ${className}`}
    >
      <span
        aria-hidden="true"
        className={`mt-px grid size-5 shrink-0 place-items-center rounded-full ${iconBg}`}
      >
        <Icon className={`size-3.5 ${icon}`} strokeWidth={1.85} />
      </span>
      <p className="min-w-0 break-words leading-5">{children}</p>
    </div>
  );
}
