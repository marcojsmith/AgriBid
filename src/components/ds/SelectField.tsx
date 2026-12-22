import { AlertTriangle, ChevronDown } from "lucide-react";

import { cn } from "@/lib/utils";

/** One option of a select field. */
export interface SelectFieldOption {
  value: string;
  label: string;
}

interface SelectFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly SelectFieldOption[];
  /** Shown while nothing is chosen; choosable again only when `optional`. */
  placeholder: string;
  /** Error text: announced, and marks the select invalid. */
  error?: string;
  /** Marks the field "optional" next to its label. */
  optional?: boolean;
  className?: string;
}

/**
 * A labelled native select styled like `TextField` (52px, `rounded-md`,
 * `foreground` border, chevron on the right). Native, so the phone shows its
 * own picker.
 *
 * @param props - Component props
 * @param props.id - The select id
 * @param props.label - The visible label
 * @param props.value - The chosen value ("" for none)
 * @param props.onChange - Called with the new value
 * @param props.options - The choices
 * @param props.placeholder - Text while nothing is chosen
 * @param props.error - Error text
 * @param props.optional - Shows "optional" after the label
 * @param props.className - Extra classes merged onto the root element
 * @returns The field
 */
export function SelectField({
  id,
  label,
  value,
  onChange,
  options,
  placeholder,
  error,
  optional,
  className,
}: SelectFieldProps) {
  const errorId = `${id}-error`;
  return (
    <div data-slot="select-field" className={cn("mb-3.5", className)}>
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
      <div className="relative">
        <select
          id={id}
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className={cn(
            "h-[52px] w-full appearance-none rounded-md border bg-card pr-10 pl-3.5 text-lead font-medium text-foreground outline-none focus:ring-2 focus:ring-ring",
            error ? "border-2 border-destructive" : "border-foreground",
            value === "" && "text-muted-foreground"
          )}
        >
          <option value="" disabled={!optional}>
            {placeholder}
          </option>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <ChevronDown
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-3.5 size-[18px] -translate-y-1/2 text-muted-foreground"
        />
      </div>
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="mt-1 flex items-start gap-1.5 text-sm font-semibold text-destructive"
        >
          <AlertTriangle
            aria-hidden="true"
            className="mt-0.5 size-[15px] shrink-0"
          />
          {error}
        </p>
      ) : null}
    </div>
  );
}
