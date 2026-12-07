import { Check } from "lucide-react";
import type {
  ChangeEvent,
  InputHTMLAttributes,
  KeyboardEvent,
  MouseEvent,
  ReactElement,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from "react";
import {
  Children,
  Fragment,
  forwardRef,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { useAnchoredFloatingPosition } from "./anchored-floating";
import { joinClassNames } from "./class-names";
import styles from "./form-controls.module.css";

export type InputProps = InputHTMLAttributes<HTMLInputElement>;

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { className, ...props },
  ref,
) {
  return <input ref={ref} className={joinClassNames(styles.control, className)} {...props} />;
});

export type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement>;

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { className, ...props },
  ref,
) {
  return (
    <textarea
      ref={ref}
      className={joinClassNames(styles.control, styles.textarea, className)}
      {...props}
    />
  );
});

export type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & {
  /** Preferred vertical opening side; flips automatically only if clipped by the viewport edge. */
  preferredSide?: "bottom" | "top";
};

interface ParsedOption {
  kind: "option";
  value: string;
  label: string;
  disabled: boolean;
}

interface ParsedGroup {
  kind: "group";
  label: string;
  options: ParsedOption[];
}

type ParsedEntry = ParsedOption | ParsedGroup;

function extractNodeText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractNodeText).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractNodeText(node.props.children);
  }
  return "";
}

function parseSelectChildren(children: ReactNode, inheritedDisabled = false): ParsedEntry[] {
  const entries: ParsedEntry[] = [];
  for (const child of Children.toArray(children)) {
    if (!isValidElement(child)) continue;
    const el = child as ReactElement<{
      value?: string | number | readonly string[];
      label?: string;
      disabled?: boolean;
      children?: ReactNode;
    }>;
    if (el.type === Fragment) {
      entries.push(...parseSelectChildren(el.props.children, inheritedDisabled));
      continue;
    }
    if (el.type === "option") {
      const label = el.props.label ?? extractNodeText(el.props.children);
      const value = el.props.value !== undefined ? String(el.props.value) : label;
      entries.push({
        kind: "option",
        value,
        label,
        disabled: inheritedDisabled || Boolean(el.props.disabled),
      });
      continue;
    }
    if (el.type === "optgroup") {
      const groupDisabled = inheritedDisabled || Boolean(el.props.disabled);
      const nested = parseSelectChildren(el.props.children, groupDisabled).filter(
        (entry): entry is ParsedOption => entry.kind === "option",
      );
      entries.push({
        kind: "group",
        label: el.props.label ?? "",
        options: nested,
      });
    }
  }
  return entries;
}

function flattenOptions(entries: ParsedEntry[]): ParsedOption[] {
  const result: ParsedOption[] = [];
  for (const entry of entries) {
    if (entry.kind === "option") result.push(entry);
    else result.push(...entry.options);
  }
  return result;
}

export const Select = forwardRef<HTMLButtonElement, SelectProps>(function Select(
  {
    className,
    children,
    value,
    defaultValue,
    onChange,
    disabled = false,
    id,
    name,
    title,
    style,
    tabIndex,
    onBlur,
    onFocus,
    onKeyDown,
    preferredSide = "bottom",
    "aria-label": ariaLabel,
    "aria-labelledby": ariaLabelledBy,
    "aria-describedby": ariaDescribedBy,
    "aria-invalid": ariaInvalid,
    "aria-required": ariaRequired,
  },
  forwardedRef,
) {
  const listboxId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const entries = useMemo(() => parseSelectChildren(children), [children]);
  const options = useMemo(() => flattenOptions(entries), [entries]);

  const isControlled = value !== undefined;
  const [uncontrolledValue, setUncontrolledValue] = useState<string>(() => {
    if (defaultValue !== undefined) return String(defaultValue);
    return options[0]?.value ?? "";
  });

  const currentValue = isControlled
    ? String(Array.isArray(value) ? (value[0] ?? "") : value)
    : uncontrolledValue;

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === currentValue) ?? options[0],
    [options, currentValue],
  );

  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);

  const setTriggerNode = useCallback(
    (node: HTMLButtonElement | null) => {
      triggerRef.current = node;
      if (typeof forwardedRef === "function") {
        forwardedRef(node);
      } else if (forwardedRef && typeof forwardedRef === "object") {
        (forwardedRef as { current: HTMLButtonElement | null }).current = node;
      }
    },
    [forwardedRef],
  );

  useAnchoredFloatingPosition({
    open,
    anchorRef: triggerRef,
    floatingRef: menuRef,
    side: preferredSide,
    align: "start",
    sideOffset: 8,
    margin: 8,
    matchMinWidth: 112,
  });

  const closeMenu = useCallback(() => {
    setOpen(false);
    setHighlightedIndex(-1);
  }, []);

  const commitValue = useCallback(
    (nextValue: string) => {
      if (!isControlled) {
        setUncontrolledValue(nextValue);
      }
      closeMenu();
      if (nextValue !== currentValue && onChange) {
        const target = { value: nextValue, name: name ?? "" };
        onChange({
          target,
          currentTarget: target,
        } as unknown as ChangeEvent<HTMLSelectElement>);
      }
      triggerRef.current?.focus();
    },
    [closeMenu, currentValue, isControlled, name, onChange],
  );

  const findNextEnabledIndex = useCallback(
    (startIndex: number, step: 1 | -1) => {
      if (options.length === 0) return -1;
      for (let offset = 1; offset <= options.length; offset += 1) {
        const candidate = (startIndex + step * offset + options.length) % options.length;
        if (!options[candidate]?.disabled) return candidate;
      }
      return -1;
    },
    [options],
  );

  const openMenu = useCallback(() => {
    if (disabled || options.length === 0) return;
    const currentIdx = options.findIndex((opt) => opt.value === currentValue && !opt.disabled);
    const initialIdx = currentIdx >= 0 ? currentIdx : options.findIndex((opt) => !opt.disabled);
    setHighlightedIndex(initialIdx);
    setOpen(true);
  }, [currentValue, disabled, options]);

  const toggleMenu = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      if (open) closeMenu();
      else openMenu();
    },
    [closeMenu, open, openMenu],
  );

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      closeMenu();
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeMenu();
        triggerRef.current?.focus();
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        event.stopPropagation();
        setHighlightedIndex((prev) => findNextEnabledIndex(prev < 0 ? -1 : prev, 1));
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        setHighlightedIndex((prev) => findNextEnabledIndex(Math.max(prev, 0), -1));
        return;
      }
      if (event.key === "Home") {
        event.preventDefault();
        event.stopPropagation();
        setHighlightedIndex(options.findIndex((opt) => !opt.disabled));
        return;
      }
      if (event.key === "End") {
        event.preventDefault();
        event.stopPropagation();
        for (let idx = options.length - 1; idx >= 0; idx -= 1) {
          if (!options[idx]?.disabled) {
            setHighlightedIndex(idx);
            break;
          }
        }
        return;
      }
      if (event.key === "Enter" || event.key === " ") {
        if (
          highlightedIndex >= 0 &&
          options[highlightedIndex] &&
          !options[highlightedIndex].disabled
        ) {
          event.preventDefault();
          event.stopPropagation();
          commitValue(options[highlightedIndex].value);
        }
      }
    };
    window.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [closeMenu, commitValue, findNextEnabledIndex, highlightedIndex, open, options]);

  const handleTriggerKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>) => {
      onKeyDown?.(event as unknown as KeyboardEvent<HTMLSelectElement>);
      if (event.defaultPrevented || disabled) return;
      if (
        !open &&
        (event.key === "ArrowDown" ||
          event.key === "ArrowUp" ||
          event.key === "Enter" ||
          event.key === " ")
      ) {
        event.preventDefault();
        event.stopPropagation();
        openMenu();
      }
    },
    [disabled, onKeyDown, open, openMenu],
  );

  let flatCursor = -1;
  const portalRoot =
    typeof document !== "undefined" ? (document.fullscreenElement ?? document.body) : null;

  return (
    <>
      <button
        ref={setTriggerNode}
        type="button"
        role="combobox"
        id={id}
        name={name}
        title={title}
        style={style}
        disabled={disabled}
        tabIndex={tabIndex}
        data-loom-select="1"
        data-open={open ? "true" : undefined}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        aria-invalid={ariaInvalid}
        aria-required={ariaRequired}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        className={joinClassNames(styles.control, styles.select, styles.selectTrigger, className)}
        onClick={toggleMenu}
        onKeyDown={handleTriggerKeyDown}
        onBlur={onBlur as unknown as SelectHTMLAttributes<HTMLButtonElement>["onBlur"]}
        onFocus={onFocus as unknown as SelectHTMLAttributes<HTMLButtonElement>["onFocus"]}
      >
        <span className={styles.selectLabel}>{selectedOption?.label ?? ""}</span>
      </button>
      {open && portalRoot
        ? createPortal(
            <div
              ref={menuRef}
              id={listboxId}
              role="listbox"
              aria-label={ariaLabel}
              className={joinClassNames(styles.selectPopover, "nodrag nopan nowheel")}
              style={{ position: "fixed", overscrollBehavior: "contain" }}
              onPointerDown={(event) => event.stopPropagation()}
              onMouseDown={(event) => event.stopPropagation()}
              onWheel={(event) => event.stopPropagation()}
            >
              {entries.map((entry, entryIndex) => {
                if (entry.kind === "group") {
                  return (
                    <fieldset
                      key={`group-${entryIndex}-${entry.label}`}
                      aria-label={entry.label}
                      className={styles.selectGroup}
                    >
                      {entry.label ? (
                        <div className={styles.selectGroupLabel}>{entry.label}</div>
                      ) : null}
                      {entry.options.map((opt) => {
                        flatCursor += 1;
                        const optionIndex = flatCursor;
                        const isSelected = opt.value === currentValue;
                        const isHighlighted = optionIndex === highlightedIndex;
                        return (
                          <button
                            key={`${opt.value}-${optionIndex}`}
                            type="button"
                            role="option"
                            disabled={opt.disabled}
                            aria-selected={isSelected}
                            className={joinClassNames(
                              styles.selectOption,
                              isSelected ? styles.selectOptionSelected : undefined,
                              isHighlighted ? styles.selectOptionHighlighted : undefined,
                            )}
                            onMouseEnter={() => {
                              if (!opt.disabled) setHighlightedIndex(optionIndex);
                            }}
                            onClick={(event) => {
                              event.stopPropagation();
                              if (!opt.disabled) commitValue(opt.value);
                            }}
                          >
                            <span className={styles.selectOptionText}>{opt.label}</span>
                            {isSelected ? (
                              <Check
                                size={13}
                                strokeWidth={2}
                                className={styles.selectOptionCheck}
                                aria-hidden="true"
                              />
                            ) : null}
                          </button>
                        );
                      })}
                    </fieldset>
                  );
                }

                flatCursor += 1;
                const optionIndex = flatCursor;
                const isSelected = entry.value === currentValue;
                const isHighlighted = optionIndex === highlightedIndex;
                return (
                  <button
                    key={`${entry.value}-${optionIndex}`}
                    type="button"
                    role="option"
                    disabled={entry.disabled}
                    aria-selected={isSelected}
                    className={joinClassNames(
                      styles.selectOption,
                      isSelected ? styles.selectOptionSelected : undefined,
                      isHighlighted ? styles.selectOptionHighlighted : undefined,
                    )}
                    onMouseEnter={() => {
                      if (!entry.disabled) setHighlightedIndex(optionIndex);
                    }}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (!entry.disabled) commitValue(entry.value);
                    }}
                  >
                    <span className={styles.selectOptionText}>{entry.label}</span>
                    {isSelected ? (
                      <Check
                        size={13}
                        strokeWidth={2}
                        className={styles.selectOptionCheck}
                        aria-hidden="true"
                      />
                    ) : null}
                  </button>
                );
              })}
            </div>,
            portalRoot,
          )
        : null}
    </>
  );
});
