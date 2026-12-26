import type { ReactNode, RefObject } from "react";

import { SheetDialogContent } from "@/components/ds/SheetDialogContent";
import { showToast } from "@/components/ds/showToast";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogTitle } from "@/components/ui/dialog";

import { ErrorNote } from "./ErrorNote";
import { useAdminRequest } from "./useAdminRequest";

interface RevokeDialogProps {
  title: string;
  confirmLabel: string;
  /** What stops working. */
  children: ReactNode;
  revoke: () => Promise<unknown>;
  doneMessage: string;
  /** Focused when the dialog closes. */
  returnFocusRef: RefObject<HTMLElement | null>;
  /** `revoked` is false when the admin backed out. */
  onClose: (revoked: boolean) => void;
}

/**
 * Confirms a revoke. It stays open, with the reason, if the server refuses.
 *
 * @param props - Component props
 * @param props.title - The question
 * @param props.confirmLabel - Text of the destructive button
 * @param props.children - What stops working
 * @param props.revoke - Sends the request
 * @param props.doneMessage - Toast on success
 * @param props.returnFocusRef - Focused on close
 * @param props.onClose - Called to close it
 * @returns The dialog
 */
export function RevokeDialog({
  title,
  confirmLabel,
  children,
  revoke,
  doneMessage,
  returnFocusRef,
  onClose,
}: RevokeDialogProps) {
  const { busy, error, run } = useAdminRequest();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose(false);
      }}
    >
      <SheetDialogContent
        showCloseIcon={false}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusRef.current?.focus();
        }}
      >
        <DialogTitle className="text-xl break-words">{title}</DialogTitle>
        <DialogDescription className="text-body break-words text-foreground">
          {children}
        </DialogDescription>
        <ErrorNote message={error} />
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          <Button
            variant="outline"
            className="sm:h-10"
            disabled={busy}
            onClick={() => {
              onClose(false);
            }}
          >
            Cancel
          </Button>
          <Button
            variant="destructive"
            className="sm:h-10"
            disabled={busy}
            aria-busy={busy}
            onClick={() => {
              void run(revoke, () => {
                showToast(doneMessage);
                onClose(true);
              });
            }}
          >
            {confirmLabel}
          </Button>
        </div>
      </SheetDialogContent>
    </Dialog>
  );
}
