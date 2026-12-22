import { useState } from "react";
import { useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";
import type { FunctionReturnType } from "convex/server";

import { LoadingIndicator } from "@/components/LoadingIndicator";
import { LotSpecsFields } from "@/components/lot-specs/LotSpecsFields";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  buildSpecChanges,
  getLotSpecsError,
  PHOTO_ANGLES,
  PHOTO_ANGLE_LABELS,
  type LotSpecChanges,
  type LotSpecValues,
  type PhotoAngle,
} from "@/lib/lotSpecs";

/** What the dialog saves: only what changed. */
export type LotEditChanges = LotSpecChanges & {
  /** The whole angle map, when any photo's angle changed. */
  imageAngles?: Record<string, PhotoAngle>;
};

/** The lot fields {@link LotSpecsDialog} needs. */
export interface LotSpecsTarget {
  _id: Id<"lots">;
  title: string;
}

/** Props for {@link LotSpecsDialog}. */
export interface LotSpecsDialogProps {
  /** The lot being edited; the dialog is closed when null. */
  lot: LotSpecsTarget | null;
  /** Whether a save is in flight. */
  isSaving: boolean;
  /** Called when the dialog is dismissed. */
  onClose: () => void;
  /** Called with the changed values. */
  onSave: (changes: LotEditChanges) => void;
}

type LotEditDetails = NonNullable<
  FunctionReturnType<typeof api.auctions.getLotEditDetails>
>;

/**
 * The angle of every captioned photo, keyed by photo reference.
 *
 * @param photos - The lot's photos
 * @returns The angle map
 */
function anglesOf(
  photos: LotEditDetails["photos"]
): Record<string, PhotoAngle> {
  return Object.fromEntries(
    photos.flatMap((photo) =>
      photo.angle ? [[photo.ref, photo.angle] as const] : []
    )
  );
}

/**
 * Inner form, mounted once the saved details are in, so its draft and its
 * "what changed" baseline both start from them and later updates of the lot
 * never overwrite what the admin typed.
 *
 * @param props - Component props.
 * @param props.details - The lot's saved specs and photos.
 * @param props.isSaving - Whether a save is in flight.
 * @param props.onClose - Dismiss handler.
 * @param props.onSave - Save handler.
 * @returns The dialog body.
 */
function SpecsForm({
  details,
  isSaving,
  onClose,
  onSave,
}: Omit<LotSpecsDialogProps, "lot"> & { details: LotEditDetails }) {
  const [saved] = useState(details);
  const [values, setValues] = useState<LotSpecValues>({
    powerKw: saved.powerKw,
    drive: saved.drive,
    transmission: saved.transmission,
    frontTyrePct: saved.frontTyrePct,
    rearTyrePct: saved.rearTyrePct,
    serialNumber: saved.serialNumber,
  });
  const [angles, setAngles] = useState(() => anglesOf(saved.photos));

  const anglesChanged = saved.photos.some(
    (photo) => angles[photo.ref] !== photo.angle
  );
  const changes: LotEditChanges = {
    ...buildSpecChanges(saved, values),
    ...(anglesChanged && { imageAngles: angles }),
  };
  const canSave =
    getLotSpecsError(values) === null && Object.keys(changes).length > 0;

  /**
   * Captions one photo. Each angle belongs to one photo, so picking an angle
   * that another photo has moves it here.
   *
   * @param ref - The photo
   * @param value - The chosen angle, or "" for none
   */
  const setAngle = (ref: string, value: string): void => {
    const angle = PHOTO_ANGLES.find((known) => known === value);
    setAngles((current) => {
      const others = Object.entries(current).filter(
        ([key, held]) => key !== ref && held !== angle
      );
      return Object.fromEntries(
        angle ? [...others, [ref, angle] as const] : others
      );
    });
  };

  return (
    <>
      <LotSpecsFields
        idPrefix="admin-lot-spec"
        values={values}
        disabled={isSaving}
        onChange={(patch) => {
          setValues((prev) => ({ ...prev, ...patch }));
        }}
      />
      {saved.photos.length > 0 && (
        <fieldset className="space-y-2 border-t pt-3">
          <legend className="sr-only">Photo angles</legend>
          <p aria-hidden="true" className="text-sm font-semibold">
            Photo angles
          </p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {saved.photos.map((photo, index) => {
              const name = `Photo ${String(index + 1)}`;
              return (
                <li key={photo.ref} className="flex items-center gap-2">
                  {photo.url ? (
                    <img
                      src={photo.url}
                      alt={name}
                      className="size-14 shrink-0 rounded-md border object-cover"
                    />
                  ) : (
                    <span className="flex size-14 shrink-0 items-center justify-center rounded-md border text-center text-xs text-muted-foreground">
                      {name}
                    </span>
                  )}
                  <select
                    aria-label={`${name} angle`}
                    value={angles[photo.ref] ?? ""}
                    disabled={isSaving}
                    onChange={(event) => {
                      setAngle(photo.ref, event.target.value);
                    }}
                    className="border-input bg-background h-11 w-full min-w-0 rounded-md border px-3 text-base md:text-sm"
                  >
                    <option value="">No angle</option>
                    {PHOTO_ANGLES.map((angle) => (
                      <option key={angle} value={angle}>
                        {PHOTO_ANGLE_LABELS[angle]}
                      </option>
                    ))}
                  </select>
                </li>
              );
            })}
          </ul>
        </fieldset>
      )}
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={isSaving}>
          Cancel
        </Button>
        <Button
          onClick={() => {
            onSave(changes);
          }}
          disabled={isSaving || !canSave}
        >
          Save
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * Loads the lot's saved specs and photos, then shows the form.
 *
 * @param props - Component props.
 * @returns The dialog body.
 */
function SpecsBody(props: LotSpecsDialogProps & { lot: LotSpecsTarget }) {
  const { lot, onClose } = props;
  const details = useQuery(api.auctions.getLotEditDetails, { lotId: lot._id });

  return (
    <>
      <DialogHeader>
        <DialogTitle>Lot specs</DialogTitle>
        <DialogDescription>{lot.title}</DialogDescription>
      </DialogHeader>
      {details ? (
        <SpecsForm {...props} details={details} />
      ) : (
        <>
          {details === undefined ? (
            <LoadingIndicator className="mx-auto" />
          ) : (
            <p className="text-sm text-muted-foreground">
              This lot no longer exists.
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
          </DialogFooter>
        </>
      )}
    </>
  );
}

/**
 * Admin dialog to edit a lot's machine specs and photo angles.
 *
 * @param props - Component props.
 * @returns The dialog element.
 */
export function LotSpecsDialog(props: LotSpecsDialogProps) {
  const { lot, onClose } = props;
  return (
    <Dialog
      open={lot !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        {lot && <SpecsBody key={lot._id} {...props} lot={lot} />}
      </DialogContent>
    </Dialog>
  );
}
