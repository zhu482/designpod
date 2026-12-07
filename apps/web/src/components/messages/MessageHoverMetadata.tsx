import type { ReactNode } from "react";

export function MessageHoverMetadata({
  side,
  pinned = false,
  compact = true,
  timestamp,
  children,
}: {
  side: "start" | "end";
  pinned?: boolean;
  compact?: boolean;
  timestamp?: string;
  children: ReactNode;
}) {
  if (!compact) {
    return (
      <div
        data-testid="message-hover-rail"
        data-compact="false"
        className={`mt-1.5 flex w-full items-center gap-2 ${
          side === "end" ? "justify-start" : "justify-end"
        }`}
      >
        {children}
        {timestamp ? (
          <span className="text-caption text-muted-foreground/80 tabular-nums">{timestamp}</span>
        ) : null}
      </div>
    );
  }

  // Touch shows the rail in-flow below the bubble; hover-capable pointers reveal it beside the bubble on demand.
  const reveal = pinned
    ? "pointer-events-auto opacity-100"
    : "pointer-events-auto opacity-100 [@media(hover:hover)_and_(pointer:fine)]:pointer-events-none [@media(hover:hover)_and_(pointer:fine)]:opacity-0 [@media(hover:hover)_and_(pointer:fine)]:group-hover/message:pointer-events-auto [@media(hover:hover)_and_(pointer:fine)]:group-hover/message:opacity-100 [@media(hover:hover)_and_(pointer:fine)]:focus-within:pointer-events-auto [@media(hover:hover)_and_(pointer:fine)]:focus-within:opacity-100";

  return (
    <div
      data-testid="message-hover-rail"
      className={`absolute top-1/2 z-10 flex -translate-y-1/2 items-center transition-opacity ${reveal} ${
        side === "end" ? "start-full ms-1" : "end-full me-1"
      } [@media(hover:none)]:static [@media(hover:none)]:mt-1 [@media(hover:none)]:w-full [@media(hover:none)]:translate-y-0 ${
        side === "end"
          ? "[@media(hover:none)]:ms-0 [@media(hover:none)]:justify-start"
          : "[@media(hover:none)]:me-0 [@media(hover:none)]:justify-end"
      }`}
    >
      {children}
    </div>
  );
}
