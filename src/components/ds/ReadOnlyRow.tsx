import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

interface ReadOnlyRowProps {
  /** Muted label above the value, e.g. "Opening bid". */
  label: string;
  value: ReactNode;
  /** Optional action on the right, e.g. an "Edit" button or link. */
  action?: ReactNode;
  className?: string;
}

/**
 * A read-only summary row (Sell review, seller details): a 14px muted label,
 * the value at 16px/500 under it, an optional action on the right, and a
 * divider above. Use it to show what was entered elsewhere.
 *
 * @param props - Component props
 * @param props.label - The label
 * @param props.value - The value
 * @param props.action - The action on the right
 * @param props.className - Extra classes merged onto the root element
 * @returns The row
 */
export function ReadOnlyRow({
  label,
  value,
  action,
  className,
}: ReadOnlyRowProps) {
  return (
    <div
      data-slot="read-only-row"
      className={cn(
        "flex items-center gap-3 border-t border-border py-2.5",
        className
      )}
    >
      <dl className="m-0 min-w-0 flex-1">
        <dt className="text-sm text-muted-foreground">{label}</dt>
        <dd className="m-0 text-base font-medium">{value}</dd>
      </dl>
      {action}
    </div>
  );
}
