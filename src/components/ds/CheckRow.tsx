import { Check } from "lucide-react";

import { cn } from "@/lib/utils";

interface CheckRowProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  className?: string;
}

/**
 * A full-width tick row (52px, divider below): a 26px `rounded` box, filled
 * `primary` with a check when ticked, then the label. The real checkbox is
 * visually hidden, so it keeps keyboard and screen reader behaviour.
 *
 * @param props - Component props
 * @param props.label - What the tick says
 * @param props.checked - Ticked or not
 * @param props.onChange - Called with the new value
 * @param props.className - Extra classes merged onto the root element
 * @returns The row
 */
export function CheckRow({
  label,
  checked,
  onChange,
  className,
}: CheckRowProps) {
  return (
    <label
      data-slot="check-row"
      className={cn(
        "flex min-h-[52px] cursor-pointer items-center gap-3 border-b border-border text-base",
        className
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => {
          onChange(e.target.checked);
        }}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className="inline-flex size-[26px] shrink-0 items-center justify-center rounded border-[1.5px] border-muted-foreground bg-card text-transparent peer-checked:border-primary peer-checked:bg-primary peer-checked:text-primary-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring"
      >
        <Check className="size-[18px]" />
      </span>
      {label}
    </label>
  );
}
