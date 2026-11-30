import { useState } from "react";
import { Loader2 } from "lucide-react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { formatSastDate } from "@/lib/dates";
import {
  firstOpenStep,
  formFromDraft,
  photoProgress,
  type SellDraft,
  type SellSettings,
} from "@/lib/sellForm";

interface ResumeDraftProps {
  draft: SellDraft;
  settings: SellSettings;
  onContinue: () => void;
  onNew: () => void;
  /** Deletes the draft; resolves when done. */
  onDelete: () => Promise<void>;
  /** The clock (ms), for the step a draft opens on. */
  now: number;
}

/**
 * The Sell page when a draft exists: the draft (photo, title, photo count,
 * step, when it was saved) with Continue draft, Start a new listing and
 * Delete this draft (asks first).
 *
 * @param props - Component props
 * @param props.draft - The latest draft
 * @param props.settings - The photo rules
 * @param props.onContinue - Opens the draft
 * @param props.onNew - Starts a new listing
 * @param props.onDelete - Deletes the draft
 * @param props.now - The clock
 * @returns The screen
 */
export function ResumeDraft({
  draft,
  settings,
  onContinue,
  onNew,
  onDelete,
  now,
}: ResumeDraftProps) {
  const [asking, setAsking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const form = formFromDraft(draft);
  const progress = photoProgress(form, settings);
  const step = firstOpenStep(form, settings, now);
  const cover =
    draft.photos.find((p) => p.ref === form.photos.front)?.url ??
    draft.photos.find((p) => p.url)?.url ??
    null;
  const title = draft.title.trim() === "" ? "New listing" : draft.title;

  return (
    <div className="mx-auto max-w-[760px]">
      <h1 className="mt-1 mb-3 font-display text-[27px] font-semibold">
        Sell equipment
      </h1>
      <div className="flex items-center gap-3 border-y border-border py-3">
        <div className="aspect-[4/3] w-24 shrink-0 overflow-hidden rounded-md bg-muted">
          {cover ? (
            <img
              src={cover}
              alt=""
              className="size-full object-cover dark:brightness-[.92]"
            />
          ) : null}
        </div>
        <div className="min-w-0 flex-1">
          <b className="block text-base font-semibold">{title}</b>
          <small className="block text-sm text-muted-foreground">
            {`Draft · ${String(progress.have)} of ${String(progress.total)} photos · Step ${String(step)} of 4`}
          </small>
          <small className="block text-sm text-muted-foreground">
            {`Saved ${formatSastDate(draft.updatedAt)}`}
          </small>
        </div>
      </div>
      <div className="mt-5 grid gap-2">
        <Button
          className="w-full text-[15px] font-semibold"
          onClick={onContinue}
        >
          Continue draft
        </Button>
        <Button
          variant="outline"
          className="w-full text-[15px] font-semibold"
          onClick={onNew}
        >
          Start a new listing
        </Button>
      </div>
      <p className="mt-3.5 mb-0 text-center">
        <button
          type="button"
          onClick={() => {
            setAsking(true);
          }}
          className="inline-flex min-h-11 items-center text-[15px] font-semibold underline underline-offset-2"
        >
          Delete this draft
        </button>
      </p>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this draft?</AlertDialogTitle>
            <AlertDialogDescription>
              Its photos and details are deleted. You can&apos;t undo this.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              onClick={(event) => {
                event.preventDefault();
                setDeleting(true);
                void onDelete().finally(() => {
                  setDeleting(false);
                  setAsking(false);
                });
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? (
                <Loader2 aria-hidden="true" className="animate-spin" />
              ) : null}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
