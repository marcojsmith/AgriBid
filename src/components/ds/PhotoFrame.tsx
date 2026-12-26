import { useState } from "react";
import { Tractor } from "lucide-react";

import { cn } from "@/lib/utils";

interface PhotoFrameProps {
  /** Image URL; when missing a branded empty state is shown. */
  src?: string | null;
  /** Smaller copies the browser may fetch instead of `src` (needs `sizes`). */
  srcSet?: string;
  /** How wide the photo is drawn, for picking from `srcSet`. */
  sizes?: string;
  /** Required description (also labels the empty state). */
  alt: string;
  /** Aspect ratio: events use 16:9, lots and galleries 4:3. */
  ratio?: "16:9" | "4:3";
  /** Fill the parent instead of using an aspect ratio (used by `EventMosaic`). */
  fill?: boolean;
  /** Load eagerly (above-the-fold hero image only). */
  eager?: boolean;
  /** Mark the first visible image as high priority. */
  priority?: boolean;
  className?: string;
}

/**
 * A photo in a fixed aspect ratio with `object-fit: cover`, 8px radius and
 * lazy loading. Shows a branded placeholder when there is no image or it
 * fails to load.
 *
 * Use it for every event, lot or gallery photo so crops stay consistent.
 *
 * @param props - Component props
 * @param props.src - Image URL; a branded empty state is shown when missing
 * @param props.srcSet - Smaller copies; `src` alone is tried if one fails
 * @param props.sizes - Drawn width, used with `srcSet`
 * @param props.alt - Required alt text (also labels the empty state)
 * @param props.ratio - Aspect ratio, 16:9 or 4:3 (default 4:3)
 * @param props.fill - Fill the parent instead of using an aspect ratio
 * @param props.eager - Load eagerly (above-the-fold hero only)
 * @param props.priority - Give the image high fetch priority
 * @param props.className - Extra classes merged onto the root element
 * @returns The framed photo
 */
export function PhotoFrame({
  src,
  srcSet,
  sizes,
  alt,
  ratio = "4:3",
  fill = false,
  eager = false,
  priority = false,
  className,
}: PhotoFrameProps) {
  // A photo whose URL fails to load (deleted file, bad link) falls back to the
  // branded empty state instead of a broken-image icon with alt text.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  // A copy that fails to load is given up first: the original may be fine.
  const [failedSrcSet, setFailedSrcSet] = useState<string | null>(null);
  const copies = failedSrcSet === srcSet ? undefined : srcSet;
  const frame = cn(
    "relative overflow-hidden rounded-lg bg-muted",
    fill ? "size-full" : ratio === "16:9" ? "aspect-video" : "aspect-[4/3]",
    className
  );
  if (!src || failedSrc === src) {
    return (
      <div
        role="img"
        aria-label={alt}
        data-slot="photo-frame"
        data-empty="true"
        className={cn(
          frame,
          "flex flex-col items-center justify-center gap-1 text-muted-foreground"
        )}
      >
        <Tractor aria-hidden="true" className="size-8" />
        <span className="text-meta">No photo yet</span>
      </div>
    );
  }
  return (
    <div data-slot="photo-frame" className={frame}>
      <img
        sizes={copies ? sizes : undefined}
        srcSet={copies}
        src={src}
        alt={alt}
        loading={eager ? "eager" : "lazy"}
        fetchPriority={priority ? "high" : undefined}
        decoding="async"
        onError={() => {
          if (copies) setFailedSrcSet(copies);
          else setFailedSrc(src);
        }}
        className="absolute inset-0 size-full object-cover"
      />
    </div>
  );
}
