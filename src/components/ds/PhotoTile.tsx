import { useId } from "react";
import { AlertTriangle, Camera, Check, Play, X } from "lucide-react";

import { cn } from "@/lib/utils";

/** What a photo tile shows. */
export type PhotoTileState =
  | { kind: "empty" }
  | { kind: "done"; src: string | null }
  | { kind: "uploading"; progress: number; src: string | null }
  | { kind: "failed"; src: string | null }
  /** An older photo that is not one of our uploads: it must be uploaded again. */
  | { kind: "stale"; src: string | null };

interface PhotoTileProps {
  /** The shot, e.g. "Hour meter". */
  label: string;
  /** A 3 to 4 word tip shown under an empty tile, e.g. "Bonnet open". */
  hint?: string;
  /** A photo (camera icon) or a video (play icon). */
  media?: "photo" | "video";
  state: PhotoTileState;
  /** Called with the picked file (add or replace). Without it a done tile can't be replaced. */
  onPick?: (file: File) => void;
  /** Called by "Try again" on a failed tile. */
  onRetry?: () => void;
  /** When set, a done tile shows a remove button (optional shots only). */
  onRemove?: () => void;
  className?: string;
}

/**
 * One shot of the Sell photo list: a 4:3 tile with the shot name under it.
 * Empty: a dashed "Add" picker plus a short hint. Done: the photo with a
 * check by the name; tapping it replaces the photo. Uploading: the photo
 * dimmed with the percentage and a bar (`role="progressbar"`). Failed:
 * "Not uploaded" with "Try again", the name in the error colour. Stale: an
 * older URL-only photo dimmed with "Upload again"; tapping it replaces it.
 * Overlays use the `scrim` tokens (the same in both themes).
 *
 * @param props - Component props
 * @param props.label - The shot name
 * @param props.hint - Tip under an empty tile
 * @param props.media - Photo or video
 * @param props.state - Empty, done, uploading, failed or stale
 * @param props.onPick - Receives the picked file
 * @param props.onRetry - Retries a failed upload
 * @param props.onRemove - Removes a done optional shot
 * @param props.className - Extra classes merged onto the root element
 * @returns The tile
 */
export function PhotoTile({
  label,
  hint,
  media = "photo",
  state,
  onPick,
  onRetry,
  onRemove,
  className,
}: PhotoTileProps) {
  const inputId = useId();
  const noun = media === "video" ? "video" : "photo";
  const picker = (
    <input
      id={inputId}
      type="file"
      accept={media === "video" ? "video/*" : "image/*"}
      className="sr-only"
      aria-label={`${state.kind === "empty" ? "Add" : "Replace"} ${label} ${noun}`}
      onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (file) onPick?.(file);
      }}
    />
  );
  const preview =
    state.kind !== "empty" && state.src ? (
      <img
        src={state.src}
        alt=""
        className="size-full object-cover dark:brightness-[.92]"
      />
    ) : state.kind !== "empty" ? (
      <span className="flex size-full items-center justify-center bg-muted text-primary">
        {media === "video" ? (
          <Play aria-hidden="true" className="size-7 fill-current" />
        ) : (
          <Camera aria-hidden="true" className="size-7" />
        )}
      </span>
    ) : null;

  return (
    <div
      data-slot="photo-tile"
      data-state={state.kind}
      className={cn("min-w-0", className)}
    >
      <div className="relative aspect-[4/3] overflow-hidden rounded-md bg-muted">
        {state.kind === "empty" ? (
          <label
            htmlFor={inputId}
            className="flex size-full cursor-pointer flex-col items-center justify-center gap-1 rounded-md border-[1.5px] border-dashed border-muted-foreground bg-card text-sm font-semibold text-primary focus-within:ring-2 focus-within:ring-ring"
          >
            {media === "video" ? (
              <Play aria-hidden="true" className="size-[26px] fill-current" />
            ) : (
              <Camera aria-hidden="true" className="size-[26px]" />
            )}
            Add
            {picker}
          </label>
        ) : (
          preview
        )}
        {state.kind === "stale" ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-scrim/60 p-2.5 text-scrim-foreground">
            <Camera aria-hidden="true" className="size-[22px]" />
            <span className="text-sm font-semibold">Upload again</span>
          </div>
        ) : null}
        {(state.kind === "done" || state.kind === "stale") && onPick ? (
          <label
            htmlFor={inputId}
            className="absolute inset-0 cursor-pointer rounded-md focus-within:ring-2 focus-within:ring-ring focus-within:ring-inset"
          >
            {picker}
          </label>
        ) : null}
        {state.kind === "uploading" ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-scrim/55 p-2.5 text-scrim-foreground">
            <span className="num text-xl font-bold">{`${String(state.progress)}%`}</span>
            <div
              role="progressbar"
              aria-label={`Uploading ${label}`}
              aria-valuenow={state.progress}
              aria-valuemin={0}
              aria-valuemax={100}
              className="h-1.5 w-[70%] rounded-full bg-scrim-foreground/35"
            >
              <i
                className="block h-full rounded-full bg-scrim-foreground"
                style={{ width: `${String(state.progress)}%` }}
              />
            </div>
          </div>
        ) : null}
        {state.kind === "failed" ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-scrim-danger/80 p-2.5 text-scrim-foreground">
            <AlertTriangle aria-hidden="true" className="size-[22px]" />
            <span className="text-sm font-semibold">Not uploaded</span>
            <button
              type="button"
              onClick={onRetry}
              aria-label={`Try again: ${label}`}
              className="inline-flex min-h-9 items-center rounded-md bg-scrim-foreground px-3 text-sm font-semibold text-urgent-solid"
            >
              Try again
            </button>
          </div>
        ) : null}
        {state.kind === "done" && onRemove ? (
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove ${label} ${noun}`}
            className="absolute top-1.5 right-1.5 flex size-8 items-center justify-center rounded-full bg-scrim/60 text-scrim-foreground"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        ) : null}
      </div>
      <p className="mt-1.5 mb-0 flex items-center justify-between text-[15px]">
        <b
          className={cn(
            "font-semibold",
            state.kind === "failed" && "text-destructive",
            state.kind === "stale" && "text-warn-fg"
          )}
        >
          {label}
        </b>
        {state.kind === "done" ? (
          <Check role="img" aria-label="Added" className="size-4 text-ok-fg" />
        ) : null}
      </p>
      {hint && state.kind === "empty" ? (
        <small className="mt-px block text-[13px] leading-snug text-muted-foreground">
          {hint}
        </small>
      ) : null}
    </div>
  );
}
