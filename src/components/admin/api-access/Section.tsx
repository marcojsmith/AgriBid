import { useState, type ReactNode, type Ref } from "react";
import { ChevronDown, ChevronRight, Plus } from "lucide-react";

import { SectionHeader } from "@/components/ds/SectionHeader";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { Button } from "@/components/ui/button";

interface SectionProps {
  title: string;
  addLabel: string;
  addRef: Ref<HTMLButtonElement>;
  onAdd: () => void;
  /** The list is still on its way. */
  loading: boolean;
  children: ReactNode;
}

/**
 * A flat page section: its heading, the add button and the list.
 *
 * @param props - Component props
 * @param props.title - Heading
 * @param props.addLabel - Text of the add button
 * @param props.addRef - Receives the add button, to return focus to
 * @param props.onAdd - Opens the add dialog
 * @param props.loading - Shows a spinner instead of the list
 * @param props.children - The list
 * @returns The section
 */
export function Section({
  title,
  addLabel,
  addRef,
  onAdd,
  loading,
  children,
}: SectionProps) {
  return (
    <section>
      <SectionHeader
        title={title}
        className="items-center border-b border-border pb-2.5 [&_h2]:font-sans [&_h2]:text-base [&_h2]:font-bold"
        controls={
          <Button ref={addRef} onClick={onAdd}>
            <Plus aria-hidden="true" />
            {addLabel}
          </Button>
        }
      />
      {loading ? (
        <div className="flex justify-center py-6">
          <LoadingIndicator />
        </div>
      ) : (
        children
      )}
    </section>
  );
}

/**
 * Revoked rows, behind a line that is closed to start with.
 *
 * @param props - Component props
 * @param props.count - How many there are; nothing is shown for none
 * @param props.children - The rows (`li` elements)
 * @returns The toggle and, when open, the list
 */
export function RevokedRows({
  count,
  children,
}: {
  count: number;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  if (count === 0) return null;
  const Icon = open ? ChevronDown : ChevronRight;
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
        className="flex min-h-11 items-center gap-1.5 rounded text-sm font-semibold text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Icon aria-hidden="true" className="size-4" />
        Revoked ({count})
      </button>
      {open ? <ul>{children}</ul> : null}
    </>
  );
}
