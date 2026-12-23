import type { Id } from "convex/_generated/dataModel";

import { createPhotoSizes } from "@/lib/image-resize";
import { uploadWithProgress } from "@/lib/uploadWithProgress";

/** How long a photo waits for its small versions before going on without. */
export const PHOTO_SIZES_TIMEOUT_MS = 30_000;

/** What {@link addPhotoSizes} needs. */
export interface PhotoSizesRequest {
  /** The uploaded, checked original. */
  storageId: Id<"_storage">;
  /** The bytes that were uploaded. */
  photo: Blob;
  /** A new upload URL. */
  generateUploadUrl: () => Promise<string>;
  /** The content check every lot file passes. */
  checkUpload: (args: {
    storageId: Id<"_storage">;
    kind: "lot_photo";
  }) => Promise<string | null>;
  /** Records the versions on the original. */
  record: (args: {
    storageId: Id<"_storage">;
    sizes: Record<"thumb" | "small" | "large", Id<"_storage">>;
  }) => Promise<boolean>;
}

/**
 * Makes, uploads, checks and records the versions.
 *
 * @param request - The photo and how to send it
 * @throws Error when a version is refused or a call fails
 */
async function sendPhotoSizes(request: PhotoSizesRequest): Promise<void> {
  const blobs = await createPhotoSizes(request.photo);
  if (!blobs) return;
  const send = async (blob: Blob): Promise<Id<"_storage">> => {
    const url = await request.generateUploadUrl();
    const storageId = (await uploadWithProgress(
      url,
      blob,
      () => undefined
    )) as Id<"_storage">;
    const refusal = await request.checkUpload({
      storageId,
      kind: "lot_photo",
    });
    if (refusal !== null) throw new Error(refusal);
    return storageId;
  };
  const [thumb, small, large] = await Promise.all([
    send(blobs.thumb),
    send(blobs.small),
    send(blobs.large),
  ]);
  await request.record({
    storageId: request.storageId,
    sizes: { thumb, small, large },
  });
}

/**
 * Gives an uploaded photo its small versions. It never rejects: a photo without
 * versions is still a good photo, so failures are only logged, and a slow
 * connection is not waited on past {@link PHOTO_SIZES_TIMEOUT_MS}.
 *
 * @param request - The photo and how to send it
 */
export async function addPhotoSizes(request: PhotoSizesRequest): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, PHOTO_SIZES_TIMEOUT_MS);
  });
  const sent = sendPhotoSizes(request).catch((error: unknown) => {
    console.warn("Photo versions not saved", error);
  });
  await Promise.race([sent, timeout]);
  clearTimeout(timer);
}
