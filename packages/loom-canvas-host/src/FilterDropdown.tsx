import { Check, ChevronDown } from "lucide-react";
import React from "react";
import { createPortal } from "react-dom";

export interface FilterDropdownOption {
  readonly value: string;
  readonly label: string;
}

export interface FilterDropdownProps {
  value: string;
  options: readonly FilterDropdownOption[];
  ariaLabel: string;
  active?: boolean;
  onChange: (value: string) => void;
  footerAction?: {
    readonly label: string;
    readonly onClick: () => void;
  };
}

export function FilterDropdown({
  value,
  options,
  ariaLabel,
  active,
  onChange,
  footerAction,
}: FilterDropdownProps) {
  const [open, setOpen] = React.useState(false);
  const [pos, setPos] = React.useState<{ left: number; top: number; minWidth: number } | null>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);

  const selectedLabel = options.find((opt) => opt.value === value)?.label ?? options[0]?.label ?? "";

  const close = React.useCallback(() => setOpen(false), []);

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  const toggleOpen = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const estWidth = Math.max(128, Math.round(rect.width + 24));
    const estHeight = Math.min(280, (options.length + (footerAction ? 1 : 0)) * 30 + 18);
    const left = Math.min(Math.max(8, rect.left), window.innerWidth - estWidth - 8);
    const top =
      rect.bottom + 4 + estHeight <= window.innerHeight ? rect.bottom + 4 : Math.max(8, rect.top - estHeight - 4);
    setPos({ left, top, minWidth: estWidth });
    setOpen(true);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`loom-filter-trigger${open ? " is-open" : ""}${active ? " is-filtered" : ""}`}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={toggleOpen}
      >
        <span className="loom-filter-trigger-label">{selectedLabel}</span>
        <ChevronDown size={12} className="loom-filter-trigger-caret" />
      </button>

      {open && pos && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={menuRef}
              className="loom-filter-menu"
              role="listbox"
              aria-label={ariaLabel}
              style={{ left: pos.left, top: pos.top, minWidth: pos.minWidth }}
              onPointerDown={(event) => event.stopPropagation()}
            >
              {options.map((option) => {
                const isSelected = option.value === value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`loom-filter-option${isSelected ? " is-selected" : ""}`}
                    onClick={() => {
                      onChange(option.value);
                      close();
                    }}
                  >
                    <span className="loom-filter-option-label">{option.label}</span>
                    {isSelected ? <Check size={13} className="loom-filter-option-check" /> : null}
                  </button>
                );
              })}
              {footerAction ? (
                <>
                  <div className="loom-assets-menu-sep" role="separator" />
                  <button
                    type="button"
                    className="loom-filter-option loom-filter-option-action"
                    onClick={() => {
                      close();
                      footerAction.onClick();
                    }}
                  >
                    <span className="loom-filter-option-label">{footerAction.label}</span>
                  </button>
                </>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
