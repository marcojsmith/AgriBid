import { useId, useRef, type KeyboardEvent } from "react";

import { cn } from "@/lib/utils";

/** One choice of a segmented field. */
export interface SegmentedFieldOption<T extends string> {
  value: T;
  label: string;
}

interface SegmentedFieldProps<T extends string> {
  /** The visible label, e.g. "Drive". */
  label: string;
  options: readonly SegmentedFieldOption<T>[];
  /** The chosen value, or undefined when nothing is chosen yet. */
  value: T | undefined;
  onChange: (value: T) => void;
  /**
   * When given, the choice can be cleared: click the chosen button again, or
   * press Delete or Backspace. Space and Enter only ever choose.
   */
  onClear?: () => void;
  /** Marks the field "optional" next to its label. */
  optional?: boolean;
  className?: string;
}

/**
 * A form choice shown as equal bordered buttons ("2WD · 4WD · Tracks", "Set a
 * reserve · No reserve"): a radiogroup with roving tabindex and arrow keys.
 * The chosen button is filled `primary`. Use it for 2 to 3 short answers in a
 * form; to switch a view of a list use `SegmentedControl`.
 *
 * @param props - Component props
 * @param props.label - The visible label (names the group)
 * @param props.options - The choices
 * @param props.value - The chosen value
 * @param props.onChange - Called with the new value
 * @param props.onClear - Clears the choice (second click, Delete, Backspace)
 * @param props.optional - Shows "optional" after the label
 * @param props.className - Extra classes merged onto the root element
 * @returns The field
 */
export function SegmentedField<T extends string>({
  label,
  options,
  value,
  onChange,
  onClear,
  optional,
  className,
}: SegmentedFieldProps<T>) {
  const labelId = useId();
  const refs = useRef(new Map<number, HTMLButtonElement>());
  const hasValue = options.some((o) => o.value === value);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, i: number) => {
    if (onClear && (event.key === "Delete" || event.key === "Backspace")) {
      event.preventDefault();
      onClear();
      return;
    }
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = (i + step + options.length) % options.length;
    const option = options.at(next);
    if (!option) return;
    onChange(option.value);
    refs.current.get(next)?.focus();
  };

  return (
    <div data-slot="segmented-field" className={cn("mb-3.5", className)}>
      <div id={labelId} className="mb-1 text-sm font-semibold">
        {label}
        {optional ? (
          <>
            {" "}
            <span className="text-meta font-normal text-muted-foreground">
              optional
            </span>
          </>
        ) : null}
      </div>
      <div role="radiogroup" aria-labelledby={labelId} className="flex gap-2">
        {options.map((option, i) => {
          const selected = option.value === value;
          return (
            <button
              key={option.value}
              ref={(el) => {
                if (el) refs.current.set(i, el);
                else refs.current.delete(i);
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={selected || (!hasValue && i === 0) ? 0 : -1}
              onClick={(event) => {
                // `detail` is 0 for a click made with Space or Enter.
                if (!selected || !onClear) onChange(option.value);
                else if (event.detail > 0) onClear();
              }}
              onKeyDown={(e) => {
                onKeyDown(e, i);
              }}
              className={cn(
                "min-h-11 flex-1 rounded-md border px-3 text-base font-medium transition-colors",
                selected
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-card text-foreground hover:border-primary"
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
