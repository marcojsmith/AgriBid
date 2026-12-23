/**
 * Client-side image compression helpers used before uploading files to
 * Convex storage. Resizing large photos client-side keeps uploads fast and
 * stops the storage bucket from filling with oversized originals.
 */

/** Longest allowed edge of an uploaded image after resizing. */
export const MAX_UPLOAD_IMAGE_DIMENSION = 1600;

/** JPEG quality used when re-encoding resized images. */
export const RESIZE_JPEG_QUALITY = 0.8;

/** Longest edge of each small version of a lot photo. */
export const PHOTO_SIZE_EDGES = { thumb: 160, small: 320, large: 640 } as const;

/** The name of a small version. */
export type PhotoSizeName = keyof typeof PHOTO_SIZE_EDGES;

/** The three small versions of a photo. */
export type PhotoSizeBlobs = Record<PhotoSizeName, Blob>;

/**
 * Target pixel dimensions for a resized image.
 */
interface TargetDimensions {
  width: number;
  height: number;
}

/**
 * Compute the pixel dimensions an image must be resized to so its longest
 * edge fits within `maxDimension`, preserving aspect ratio. Images already
 * within the limit are returned unchanged.
 *
 * @param width - Original image width in pixels.
 * @param height - Original image height in pixels.
 * @param maxDimension - Maximum allowed width or height in pixels.
 * @returns The target dimensions (unchanged when already within bounds).
 */
export function computeTargetDimensions(
  width: number,
  height: number,
  maxDimension: number
): TargetDimensions {
  const largest = Math.max(width, height);
  if (largest <= maxDimension || largest === 0) {
    return { width, height };
  }

  const scale = maxDimension / largest;
  return {
    width: Math.round(width * scale),
    height: Math.round(height * scale),
  };
}

/**
 * Draws a decoded image onto a new canvas of the given size, on white so
 * transparent PNGs don't turn black.
 *
 * @param bitmap - The decoded image.
 * @param width - Canvas width.
 * @param height - Canvas height.
 * @param smoothing - Resampling quality, when not the browser's default.
 * @returns The canvas, or null when the browser gives no 2D context.
 */
function drawOnWhite(
  bitmap: ImageBitmap,
  width: number,
  height: number,
  smoothing?: ImageSmoothingQuality
): HTMLCanvasElement | null {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext("2d");
  if (!context) return null;

  if (smoothing) context.imageSmoothingQuality = smoothing;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  return canvas;
}

/**
 * Encodes a canvas.
 *
 * @param canvas - The canvas.
 * @param type - The wanted MIME type.
 * @returns The blob, whose type may differ, or null.
 */
async function encodeCanvas(
  canvas: HTMLCanvasElement,
  type: "image/jpeg" | "image/webp"
): Promise<Blob | null> {
  return await new Promise((resolve) => {
    canvas.toBlob(resolve, type, RESIZE_JPEG_QUALITY);
  });
}

/**
 * Re-encode an image file as a JPEG whose longest edge is at most
 * `maxDimension`, drawn onto a white background so transparent PNGs don't
 * turn black. Non-image files (e.g. PDFs) are returned untouched, and any
 * failure (unsupported browser, corrupt file, unavailable canvas) falls back
 * to the original file so an upload is never blocked by resizing.
 *
 * @param file - The file selected by the user.
 * @param maxDimension - Maximum allowed edge length; defaults to
 * {@link MAX_UPLOAD_IMAGE_DIMENSION}.
 * @returns The resized JPEG blob, or the original file when resizing is
 * not applicable or fails.
 */
export async function resizeImageFile(
  file: File,
  maxDimension: number = MAX_UPLOAD_IMAGE_DIMENSION
): Promise<Blob> {
  if (!file.type.startsWith("image/")) return file;

  try {
    const bitmap = await createImageBitmap(file);
    const { width, height } = computeTargetDimensions(
      bitmap.width,
      bitmap.height,
      maxDimension
    );

    if (width === 0 || height === 0) {
      bitmap.close();
      return file;
    }

    const canvas = drawOnWhite(bitmap, width, height);
    bitmap.close();
    if (!canvas) return file;

    const blob = await encodeCanvas(canvas, "image/jpeg");

    return blob ?? file;
  } catch {
    return file;
  }
}

/**
 * Makes the small versions of a lot photo: WebP, or JPEG where the browser
 * can't encode WebP (iOS Safari answers with a PNG). Nothing is upscaled.
 *
 * @param photo - The photo as uploaded.
 * @returns The versions, or null when any of them can't be made.
 */
export async function createPhotoSizes(
  photo: Blob
): Promise<PhotoSizeBlobs | null> {
  try {
    const bitmap = await createImageBitmap(photo);
    try {
      const encode = async (edge: number): Promise<Blob> => {
        const { width, height } = computeTargetDimensions(
          bitmap.width,
          bitmap.height,
          edge
        );
        const canvas =
          width > 0 && height > 0
            ? drawOnWhite(bitmap, width, height, "high")
            : null;
        const webp = canvas && (await encodeCanvas(canvas, "image/webp"));
        if (webp?.type === "image/webp") return webp;
        const jpeg = canvas && (await encodeCanvas(canvas, "image/jpeg"));
        if (!jpeg) throw new Error("Photo could not be encoded");
        return jpeg;
      };
      // One at a time, to keep a phone's memory use down.
      return {
        thumb: await encode(PHOTO_SIZE_EDGES.thumb),
        small: await encode(PHOTO_SIZE_EDGES.small),
        large: await encode(PHOTO_SIZE_EDGES.large),
      };
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}
