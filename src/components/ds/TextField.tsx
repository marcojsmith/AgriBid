import type { HTMLAttributes, ReactNode } from "react";
import { AlertTriangle } from "lucide-react";

import { cn } from "@/lib/utils";

interface TextFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Muted help under the input, e.g. "13 digits.". Replaced by `error`. */
  hint?: string;
  /** Error text. Replaces the hint, is announced, and marks the input invalid. */
  error?: string;
  /** A boxed segment on the left of the input, e.g. "+27", with a divider. */
  prefix?: ReactNode;
  /** A muted unit on the right of the input, e.g. "hrs" or "kW". */
  suffix?: string;
  /** Marks the field "optional" next to its label. */
  optional?: boolean;
  inputMode?: HTMLAttributes<HTMLInputElement>["inputMode"];
  autoComplete?: string;
  maxLength?: number;
  /** Input type: text (default), or a native date (and time) picker. */
  type?: "text" | "date" | "datetime-local";
  /** Earliest value of a date input ("2026-11-24"). */
  min?: string;
  /** Latest value of a date input ("2026-12-02"). */
  max?: string;
  className?: string;
}

/**
 * A labelled text input for the registration and Sell forms: 15px/600 label
 * (with a muted "optional" tag), a 52px `rounded-md` input with a `border`
 * token border, an optional prefix segment and unit suffix, and a 14px muted
 * hint or a destructive error with a warning icon (`role="alert"`,
 * `aria-invalid`, `aria-describedby`).
 *
 * @param props - Component props
 * @param props.id - The input id (also the base of the hint and error ids)
 * @param props.label - The visible label
 * @param props.value - The controlled value
 * @param props.onChange - Called with the new text
 * @param props.hint - Muted help text
 * @param props.error - Error text; replaces the hint
 * @param props.prefix - A segment shown before the input
 * @param props.suffix - A unit shown after the input
 * @param props.optional - Shows "optional" after the label
 * @param props.inputMode - The virtual keyboard to show
 * @param props.autoComplete - The autocomplete token
 * @param props.maxLength - Maximum characters
 * @param props.type - Input type (text, date or datetime-local)
 * @param props.min - Earliest value of a date input
 * @param props.max - Latest value of a date input
 * @param props.className - Extra classes merged onto the root element
 * @returns The field
 */
export function TextField({
  id,
  label,
  value,
  onChange,
  hint,
  error,
  prefix,
  suffix,
  optional,
  inputMode,
  autoComplete,
  maxLength,
  type = "text",
  min,
  max,
  className,
}: TextFieldProps) {
  const helpId = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div data-slot="text-field" className={cn("mb-3.5", className)}>
      <label htmlFor={id} className="mb-1 block text-sm font-semibold">
        {label}
        {optional ? (
          <>
            {" "}
            <span className="text-meta font-normal text-muted-foreground">
              optional
            </span>
          </>
        ) : null}
      </label>
      <div
        className={cn(
          "flex h-[52px] items-center gap-2 rounded-md border bg-card px-3.5 focus-within:ring-2 focus-within:ring-ring",
          error ? "border-2 border-destructive" : "border-foreground"
        )}
      >
        {prefix ? (
          <span
            id={`${id}-prefix`}
            className="border-r border-border pr-2.5 text-lead text-muted-foreground"
          >
            {prefix}
          </span>
        ) : null}
        <input
          id={id}
          type={type}
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
          }}
          inputMode={inputMode}
          autoComplete={autoComplete}
          maxLength={maxLength}
          min={min}
          max={max}
          aria-invalid={error ? true : undefined}
          aria-describedby={
            [
              prefix ? `${id}-prefix` : null,
              suffix ? `${id}-suffix` : null,
              helpId,
            ]
              .filter(Boolean)
              .join(" ") || undefined
          }
          className="num h-full min-w-0 flex-1 border-0 bg-transparent text-lead font-medium text-foreground outline-none dark:[color-scheme:dark]"
        />
        {suffix ? (
          <span id={`${id}-suffix`} className="text-body text-muted-foreground">
            {suffix}
          </span>
        ) : null}
      </div>
      {error ? (
        <p
          id={helpId}
          role="alert"
          className="mt-1 flex items-start gap-1.5 text-sm font-semibold text-destructive"
        >
          <AlertTriangle
            aria-hidden="true"
            className="mt-0.5 size-[15px] shrink-0"
          />
          {error}
        </p>
      ) : hint ? (
        <p id={helpId} className="mt-1 text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
