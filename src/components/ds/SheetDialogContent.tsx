import type { ComponentProps } from "react";

import { DialogContent } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/**
 * The content of a dialog that is a bottom sheet on a phone and a centred
 * dialog from `sm` (admin Approve / Return lot, Mark paid). A shadcn
 * `DialogContent`, so it keeps the Radix focus trap, Escape and scrim; below
 * `sm` it docks to the bottom with a grab bar and square bottom corners.
 * Put it inside a `Dialog` with a `DialogTitle`.
 *
 * @param props - `DialogContent` props
 * @param props.className - Extra classes merged onto the content
 * @param props.children - The title, body and actions
 * @returns The dialog content
 */
export function SheetDialogContent({
  className,
  children,
  ...props
}: ComponentProps<typeof DialogContent>) {
  return (
    <DialogContent
      data-slot="sheet-dialog"
      className={cn(
        "max-h-[90dvh] gap-3 overflow-y-auto rounded-md bg-card p-5 sm:max-w-md max-sm:inset-x-0 max-sm:top-auto max-sm:bottom-0 max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none max-sm:px-4 max-sm:pt-3 motion-reduce:animate-none",
        className
      )}
      {...props}
    >
      <div
        aria-hidden="true"
        className="mx-auto h-1 w-9 rounded-full bg-border sm:hidden"
      />
      {children}
    </DialogContent>
  );
}
