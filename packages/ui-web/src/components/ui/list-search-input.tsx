import { cn } from "@opendesignbot/ui-web/lib/utils";
import { Search, X } from "lucide-react";
import type { FocusEventHandler, KeyboardEventHandler, ReactNode, Ref } from "react";
import { CommandInput } from "./command";
import { InputGroup, InputGroupAddon } from "./input-group";

export type ListSearchInputShape = "default" | "pill";
export type ListSearchInputSize = "sm" | "default" | "lg";
export type ListSearchInputSurface = "muted" | "card";

export interface ListSearchInputProps {
  query: string;
  setQuery: (query: string) => void;
  label: string;
  placeholder: string;
  inputRef?: Ref<HTMLInputElement>;
  command?: boolean;
  shape?: ListSearchInputShape;
  size?: ListSearchInputSize;
  surface?: ListSearchInputSurface;
  clearable?: boolean;
  clearLabel?: string;
  onClear?: () => void;
  autoFocus?: boolean;
  className?: string;
  inputClassName?: string;
  onKeyDown?: KeyboardEventHandler<HTMLInputElement>;
  onFocus?: FocusEventHandler<HTMLInputElement>;
  onBlur?: FocusEventHandler<HTMLInputElement>;
  "data-testid"?: string;
  trailing?: ReactNode;
}

const SIZE_CLASSES: Record<ListSearchInputSize, string> = {
  sm: "h-8!",
  default: "h-9!",
  lg: "h-10!",
};

const SURFACE_CLASSES: Record<ListSearchInputSurface, string> = {
  muted:
    "border-input/35 bg-input/30 focus-within:border-foreground/30 focus-within:bg-card dark:focus-within:bg-card",
  card: "border-border/80 bg-card focus-within:border-foreground/30",
};

export function ListSearchInput({
  query,
  setQuery,
  label,
  placeholder,
  inputRef,
  command = false,
  shape = "default",
  size = "default",
  surface = "muted",
  clearable = true,
  clearLabel,
  onClear,
  autoFocus,
  className,
  inputClassName,
  onKeyDown,
  onFocus,
  onBlur,
  "data-testid": dataTestId,
  trailing,
}: ListSearchInputProps) {
  const resolvedClearLabel =
    clearLabel ??
    (typeof document !== "undefined" &&
    (document.documentElement.lang || "").toLowerCase().startsWith("zh")
      ? "清空搜索"
      : "Clear search");
  const shared = {
    ref: inputRef,
    value: query,
    "aria-label": label,
    placeholder,
    autoComplete: "off",
    autoFocus,
    "data-testid": dataTestId,
  };

  if (command) return <CommandInput {...shared} onValueChange={setQuery} />;

  const isPill = shape === "pill";
  const showClear = clearable && query.length > 0;

  return (
    <InputGroup
      className={cn(
        "shrink-0 shadow-none! transition-colors has-[[data-slot=input-group-control]:focus-visible]:border-foreground/30 has-[[data-slot=input-group-control]:focus-visible]:ring-0",
        isPill
          ? "rounded-full! *:data-[slot=input-group-addon]:data-[align=inline-start]:pl-3!"
          : "rounded-lg! *:data-[slot=input-group-addon]:data-[align=inline-start]:pl-2.5!",
        SIZE_CLASSES[size],
        SURFACE_CLASSES[surface],
        className,
      )}
    >
      <InputGroupAddon align="inline-start">
        <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </InputGroupAddon>
      <input
        {...shared}
        type="search"
        data-slot="input-group-control"
        className={cn(
          "min-w-0 flex-1 bg-transparent py-1 text-body-sm text-foreground placeholder:text-muted-foreground/80 outline-none disabled:cursor-not-allowed disabled:opacity-50 [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden",
          showClear || trailing ? "pr-1" : isPill ? "pr-3" : "pr-2.5",
          inputClassName,
        )}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        onBlur={onBlur}
      />
      {showClear ? (
        <InputGroupAddon align="inline-end" className={isPill ? "pr-2!" : "pr-1.5!"}>
          <button
            type="button"
            aria-label={resolvedClearLabel}
            onClick={() => {
              if (onClear) onClear();
              else setQuery("");
            }}
            className="flex size-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <X className="size-3" aria-hidden="true" />
          </button>
        </InputGroupAddon>
      ) : null}
      {trailing ? (
        <InputGroupAddon align="inline-end" className={isPill ? "pr-2!" : "pr-1.5!"}>
          {trailing}
        </InputGroupAddon>
      ) : null}
    </InputGroup>
  );
}
