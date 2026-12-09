import * as Tooltip from "@radix-ui/react-tooltip";
import React from "react";

export function DocTooltipProvider({ children }: { children: React.ReactNode }) {
  return (
    <Tooltip.Provider delayDuration={160} skipDelayDuration={100}>
      {children}
    </Tooltip.Provider>
  );
}

export interface DocTooltipProps {
  label?: string | undefined;
  shortcut?: string | undefined;
  side?: "top" | "bottom" | "left" | "right";
  sideOffset?: number;
  disabled?: boolean;
  children: React.ReactElement;
}

export const DocTooltip: React.FC<DocTooltipProps> = ({
  label,
  shortcut,
  side = "top",
  sideOffset = 6,
  disabled = false,
  children,
}) => {
  if (disabled || !label) {
    return children;
  }

  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          className="loom-doc-tooltip"
          data-testid="loom-doc-tooltip"
          side={side}
          sideOffset={sideOffset}
          collisionPadding={8}
        >
          <span>{label}</span>
          {shortcut ? <kbd className="loom-doc-tooltip-kbd">{shortcut}</kbd> : null}
          <Tooltip.Arrow className="loom-doc-tooltip-arrow" width={10} height={5} />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
};
