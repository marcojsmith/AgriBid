import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";

import { showToast } from "@/components/ds/showToast";
import { resizeImageFile } from "@/lib/image-resize";
import type { PhotoAngle } from "@/lib/lotSpecs";
import { uploadWithProgress } from "@/lib/uploadWithProgress";

import { COLD_START_VIDEO_MAX_BYTES } from "../../../convex/constants";

/** A photo shot, or the cold-start video. */
export type UploadSlot = PhotoAngle | "video";

/** A slot's upload while it is not done. */
export type SlotUpload =
  | { status: "uploading"; progress: number; preview: string | null }
  | { status: "failed"; preview: string | null; file: File };

/** What {@link usePhotoUploads} returns. */
export interface PhotoUploads {
  /** Uploads in progress or failed, per slot. */
  uploads: Partial<Record<UploadSlot, SlotUpload>>;
  /** Preview URL per storage ref (saved URLs, then local copies). */
  previews: Record<string, string>;
  /** Uploads a file to a slot. */
  upload: (slot: UploadSlot, file: File) => Promise<void>;
  /** Uploads a failed slot's file again. */
  retry: (slot: UploadSlot) => void;
  /** How many slots failed. */
  failedCount: number;
}

interface Options {
  /** Saved preview URL per storage ref (from the draft). */
  savedPreviews: Record<string, string>;
  /** Called with the slot and the new storage id once it is registered. */
  onUploaded: (slot: UploadSlot, storageId: string) => void;
}

/**
 * Uploads lot photos and the cold-start video for the Sell wizard: resizes
 * photos, uploads with progress, then registers the file as the seller's own
 * (`uploads.registerUpload`) before the draft uses it. A failed upload keeps
 * its file so "Try again" needs no new pick.
 *
 * @param options - Hook options
 * @param options.savedPreviews - Preview URLs of photos already on the draft
 * @param options.onUploaded - Puts the new file on the form
 * @returns Upload state, previews and actions
 */
export function usePhotoUploads({
  savedPreviews,
  onUploaded,
}: Options): PhotoUploads {
  const generateUploadUrl = useMutation(
    api.auctions.mutations.create.generateUploadUrl
  );
  const registerUpload = useMutation(api.uploads.registerUpload);
  const [uploads, setUploads] = useState<
    Partial<Record<UploadSlot, SlotUpload>>
  >({});
  const [localPreviews, setLocalPreviews] = useState<Record<string, string>>(
    {}
  );
  const blobs = useRef<string[]>([]);

  useEffect(
    () => () => {
      for (const url of blobs.current) URL.revokeObjectURL(url);
    },
    []
  );

  const setSlot = useCallback((slot: UploadSlot, value?: SlotUpload) => {
    setUploads((prev) => {
      const rest = Object.fromEntries(
        Object.entries(prev).filter(([key]) => key !== slot)
      );
      return value ? { ...rest, [slot]: value } : rest;
    });
  }, []);

  const upload = useCallback(
    async (slot: UploadSlot, file: File): Promise<void> => {
      const isVideo = slot === "video";
      if (
        isVideo
          ? !file.type.startsWith("video/")
          : !file.type.startsWith("image/")
      ) {
        showToast(isVideo ? "Choose a video." : "Choose a photo.", "error");
        return;
      }
      if (isVideo && file.size > COLD_START_VIDEO_MAX_BYTES) {
        showToast(
          `The video can be at most ${String(COLD_START_VIDEO_MAX_BYTES / (1024 * 1024))} MB.`,
          "error"
        );
        return;
      }
      const preview = isVideo ? null : URL.createObjectURL(file);
      if (preview) blobs.current.push(preview);
      setSlot(slot, { status: "uploading", progress: 0, preview });
      try {
        const body = isVideo ? file : await resizeImageFile(file);
        const url = await generateUploadUrl();
        const storageId = await uploadWithProgress(url, body, (progress) => {
          setSlot(slot, { status: "uploading", progress, preview });
        });
        await registerUpload({
          storageId: storageId as Id<"_storage">,
          kind: isVideo ? "cold_start_video" : "lot_photo",
        });
        if (preview) {
          setLocalPreviews((prev) => ({ ...prev, [storageId]: preview }));
        }
        setSlot(slot);
        onUploaded(slot, storageId);
      } catch (error) {
        console.error("Lot upload failed", error);
        setSlot(slot, { status: "failed", preview, file });
      }
    },
    [generateUploadUrl, registerUpload, onUploaded, setSlot]
  );

  const retry = useCallback(
    (slot: UploadSlot) => {
      const current = uploads[slot];
      if (current?.status === "failed") void upload(slot, current.file);
    },
    [uploads, upload]
  );

  const failedCount = Object.values(uploads).filter(
    (u) => u.status === "failed"
  ).length;

  return {
    uploads,
    previews: { ...savedPreviews, ...localPreviews },
    upload,
    retry,
    failedCount,
  };
}
