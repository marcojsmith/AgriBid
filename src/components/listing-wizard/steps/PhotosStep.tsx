import { Banner } from "@/components/ds/Banner";
import { PhotoTile, type PhotoTileState } from "@/components/ds/PhotoTile";
import type {
  PhotoUploads,
  UploadSlot,
} from "@/hooks/listing-wizard/usePhotoUploads";
import { PHOTO_ANGLE_LABELS, type PhotoAngle } from "@/lib/lotSpecs";
import {
  formatPct,
  isLegacyPhoto,
  type PhotoProgress,
  type SellForm,
  type SellSettings,
  withoutPhoto,
} from "@/lib/sellForm";

/** The 3 to 4 word tip under a shot. */
const HINTS: Partial<Record<UploadSlot, string>> = {
  hour_meter: "Close-up of the reading",
  engine_bay: "Bonnet open",
  tyres: "Show the tread",
  serial_plate: "Helps buyers check history",
  video: "Up to 30 seconds",
};

/** Grid of photo tiles: two columns on a phone, four on a desktop. */
const GRID =
  "grid grid-cols-2 gap-x-2.5 gap-y-3.5 lg:grid-cols-4 lg:gap-x-4 lg:gap-y-5";

interface PhotosStepProps {
  form: SellForm;
  update: (change: (form: SellForm) => SellForm) => void;
  settings: SellSettings;
  progress: PhotoProgress;
  uploads: PhotoUploads;
}

/**
 * Step 1, Photos: the fixed shot list (the admin's required shots in order),
 * then the optional serial plate and cold-start video. Shows how many are in
 * and how many are still needed; Next stays off until they are all in.
 *
 * @param props - Component props
 * @param props.form - The form
 * @param props.update - Changes the form
 * @param props.settings - Commission and the shot list
 * @param props.progress - Photo count and missing shots
 * @param props.uploads - Upload state and actions
 * @returns The step
 */
export function PhotosStep({
  form,
  update,
  settings,
  progress,
  uploads,
}: PhotosStepProps) {
  const tileState = (slot: UploadSlot, ref: string | null): PhotoTileState => {
    const upload = uploads.uploads[slot];
    if (upload?.status === "uploading") {
      return {
        kind: "uploading",
        progress: upload.progress,
        src: upload.preview,
      };
    }
    if (upload?.status === "failed")
      return { kind: "failed", src: upload.preview };
    // An older URL-only photo doesn't count: it must be uploaded again.
    if (ref && isLegacyPhoto(form, ref)) {
      return { kind: "stale", src: uploads.previews[ref] ?? null };
    }
    if (ref) return { kind: "done", src: uploads.previews[ref] ?? null };
    return { kind: "empty" };
  };
  const shot = (angle: PhotoAngle, optional = false) => (
    <PhotoTile
      key={angle}
      label={PHOTO_ANGLE_LABELS[angle]}
      hint={HINTS[angle]}
      state={tileState(angle, form.photos[angle] ?? null)}
      onPick={(file) => {
        void uploads.upload(angle, file);
      }}
      onRetry={() => {
        uploads.retry(angle);
      }}
      onRemove={
        optional
          ? () => {
              update((f) => ({ ...f, photos: withoutPhoto(f.photos, angle) }));
            }
          : undefined
      }
    />
  );
  const failed = uploads.failedCount;

  return (
    <>
      <p className="mt-0 mb-3.5 text-[15px] leading-snug text-muted-foreground">
        We add it to the next sale. No listing fee. You pay{" "}
        {formatPct(settings.commissionPct)} + VAT commission when it sells.
      </p>
      <p
        id="photo-count"
        className="mt-0 mb-2.5 text-[15px] text-muted-foreground"
      >
        <b className="font-semibold text-foreground">
          {`${String(progress.have)} of ${String(progress.total)}`}
        </b>{" "}
        photos
        {progress.remaining > 0
          ? ` · add ${String(progress.remaining)} more to continue`
          : null}
      </p>
      {failed > 0 ? (
        <Banner kind="warn" className="mb-3">
          {failed === 1
            ? "1 photo didn't upload. Check your signal and try again."
            : `${String(failed)} photos didn't upload. Check your signal and try again.`}
        </Banner>
      ) : null}
      <div className={GRID}>
        {settings.requiredPhotoAngles.map((angle) => shot(angle))}
      </div>

      <h2 className="mt-5 mb-1.5 font-display text-xl font-semibold">
        Optional
      </h2>
      <div className={GRID}>
        {shot("serial_plate", true)}
        <PhotoTile
          label="Cold-start video"
          hint={HINTS.video}
          media="video"
          state={tileState("video", form.coldStartVideo)}
          onPick={(file) => {
            void uploads.upload("video", file);
          }}
          onRetry={() => {
            uploads.retry("video");
          }}
          onRemove={() => {
            update((f) => ({ ...f, coldStartVideo: null }));
          }}
        />
      </div>

      {form.extraPhotos.length > 0 ? (
        <>
          <h2 className="mt-5 mb-1.5 font-display text-xl font-semibold">
            Other photos
          </h2>
          <div className={GRID}>
            {form.extraPhotos.map((ref, i) => (
              <PhotoTile
                key={ref}
                label={`Photo ${String(i + 1)}`}
                state={{ kind: "done", src: uploads.previews[ref] ?? null }}
                onRemove={() => {
                  update((f) => ({
                    ...f,
                    extraPhotos: f.extraPhotos.filter((r) => r !== ref),
                  }));
                }}
              />
            ))}
          </div>
        </>
      ) : null}
    </>
  );
}
