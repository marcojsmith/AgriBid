import {
  useState,
  type ReactNode,
  type RefObject,
  type SubmitEvent,
} from "react";
import { Copy } from "lucide-react";

import { Banner } from "@/components/ds/Banner";
import { SheetDialogContent } from "@/components/ds/SheetDialogContent";
import { showToast } from "@/components/ds/showToast";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogTitle } from "@/components/ui/dialog";

import { ErrorNote } from "./ErrorNote";
import { useAdminRequest } from "./useAdminRequest";

interface CreateSecretDialogProps {
  title: string;
  /** Title once the value is shown. */
  createdTitle: string;
  submitLabel: string;
  /**
   * Sends the request and resolves with the shown-once value, or returns null
   * when a field is not valid.
   */
  create: () => Promise<string> | null;
  /** Focused when the dialog closes. */
  returnFocusRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  /** The form fields. */
  children: ReactNode;
}

/**
 * Creates a key or an endpoint, then shows its secret once. The value lives
 * only in this component's state: it is never logged, stored or put in the
 * URL, and is gone when the dialog closes. While it is shown only Done closes
 * the dialog, so a stray tap cannot lose it.
 *
 * @param props - Component props
 * @param props.title - Title of the form
 * @param props.createdTitle - Title once the value is shown
 * @param props.submitLabel - Text of the submit button
 * @param props.create - Sends the request
 * @param props.returnFocusRef - Focused on close
 * @param props.onClose - Called to close it
 * @param props.children - The form fields
 * @returns The dialog
 */
export function CreateSecretDialog({
  title,
  createdTitle,
  submitLabel,
  create,
  returnFocusRef,
  onClose,
  children,
}: CreateSecretDialogProps) {
  const [secret, setSecret] = useState<string | null>(null);
  const { busy, error, run } = useAdminRequest();
  const locked = busy || secret !== null;

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    // Validate on every submit; the request itself runs once at a time.
    void run(async () => (await create()) ?? null, setSecret);
  };

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      showToast("Couldn't copy. Select the text instead.", "error");
      return;
    }
    showToast("Copied");
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !locked) onClose();
      }}
    >
      <SheetDialogContent
        showCloseIcon={false}
        aria-describedby={undefined}
        onEscapeKeyDown={(event) => {
          if (locked) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (locked) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusRef.current?.focus();
        }}
      >
        <DialogTitle className="text-xl">
          {secret === null ? title : createdTitle}
        </DialogTitle>
        {secret === null ? (
          <form noValidate onSubmit={submit} className="space-y-3.5">
            <ErrorNote message={error} />
            {children}
            <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
              <Button
                variant="outline"
                className="sm:h-10"
                disabled={busy}
                onClick={onClose}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                className="sm:h-10"
                disabled={busy}
                aria-busy={busy}
              >
                {busy ? "Saving…" : submitLabel}
              </Button>
            </div>
          </form>
        ) : (
          <>
            <DialogDescription asChild>
              <div>
                <Banner kind="warn">
                  Copy it now. It can&apos;t be shown again.
                </Banner>
              </div>
            </DialogDescription>
            <div className="rounded-md border border-border bg-primary-soft p-3 text-base font-semibold break-all select-all">
              {secret}
            </div>
            <Button
              autoFocus
              variant="outline"
              onClick={() => {
                void copy(secret);
              }}
            >
              <Copy aria-hidden="true" />
              Copy
            </Button>
            <Button className="sm:h-10 sm:justify-self-end" onClick={onClose}>
              Done
            </Button>
          </>
        )}
      </SheetDialogContent>
    </Dialog>
  );
}
