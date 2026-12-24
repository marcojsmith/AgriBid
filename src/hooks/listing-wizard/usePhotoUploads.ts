import { useCallback, useEffect, useRef, useState } from "react";
import { useAction, useMutation } from "convex/react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";
import { ConvexError } from "convex/values";

import { showToast } from "@/components/ds/showToast";
import { resizeImageFile } from "@/lib/image-resize";
import type { PhotoAngle } from "@/lib/lotSpecs";
import { getRateLimit } from "@/lib/rateLimitError";
import { uploadWithProgress } from "@/lib/uploadWithProgress";
import { readVideoDuration } from "@/lib/videoDuration";

import {
  COLD_START_VIDEO_MAX_BYTES,
  COLD_START_VIDEO_MAX_SECONDS,
  UPLOAD_CANT_BE_USED,
} from "../../../convex/constants";
import { addPhotoSizes } from "./uploadPhotoSizes";

/** Phones record "30 seconds" a few frames long. */
const DURATION_LEEWAY_SECONDS = 0.5;

/** A photo shot, or the cold-start video. */
export type UploadSlot = PhotoAngle | "video";

/** A file that reached storage but is not on the form yet. */
interface StoredFile {
  storageId: Id<"_storage">;
  /** The bytes that were sent: for a photo, the resized copy. */
  body: Blob;
}

/** A slot's upload while it is not done. */
export type SlotUpload =
  | { status: "uploading"; progress: number; preview: string | null }
  | {
      status: "failed";
      preview: string | null;
      file: File;
      /** Set when only a later step failed, so a retry need not send it again. */
      stored?: StoredFile;
    };

/** What {@link usePhotoUploads} returns. */
export interface PhotoUploads {
  /** Uploads in progress or failed, per slot. */
  uploads: Partial<Record<UploadSlot, SlotUpload>>;
  /** Preview URL per storage ref (saved URLs, then local copies). */
  previews: Record<string, string>;
  /** Uploads a file to a slot. */
  upload: (slot: UploadSlot, file: File) => Promise<void>;
  /** Tries a failed slot again, re-sending its file only if it has to. */
  retry: (slot: UploadSlot) => void;
  /** How many slots failed. */
  failedCount: number;
  /** How many uploads are still running (upload or registration). */
  pendingCount: number;
  /**
   * Resolves once every upload in flight has finished (registered and on the
   * form, or failed). Resolves at once when nothing is uploading.
   */
  settle: () => Promise<void>;
}

interface Options {
  /** Saved preview URL per storage ref (from the draft). */
  savedPreviews: Record<string, string>;
  /** Called with the slot and the new storage id once it is registered. */
  onUploaded: (slot: UploadSlot, storageId: string) => void;
}

/**
 * Whether the server refused the stored file itself, so it must be sent again.
 *
 * @param error - What the check threw
 * @returns True for the "can't be used" error, not a rate limit or lost network
 */
function isUnusable(error: unknown): boolean {
  return error instanceof ConvexError && error.data === UPLOAD_CANT_BE_USED;
}

/**
 * Uploads lot photos and the cold-start video for the Sell wizard: resizes
 * photos, uploads with progress, then has the server claim the file for the
 * seller and check its contents (`uploadChecks.checkUpload`) before the draft
 * uses it, along with a photo's small versions ({@link addPhotoSizes}). A failed
 * upload keeps its file so "Try again" needs no new pick. Once the file is in
 * storage its id is kept too, and "Try again" only repeats the check, unless the
 * server can no longer use the stored file.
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
  const checkUpload = useAction(api.uploadChecks.checkUpload);
  const recordPhotoSizes = useMutation(api.uploads.recordPhotoSizes);
  const [uploads, setUploads] = useState<
    Partial<Record<UploadSlot, SlotUpload>>
  >({});
  const [localPreviews, setLocalPreviews] = useState<Record<string, string>>(
    {}
  );
  const blobs = useRef<string[]>([]);
  const inFlight = useRef(new Set<Promise<void>>());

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

  const send = useCallback(
    async (
      slot: UploadSlot,
      file: File,
      previous?: StoredFile
    ): Promise<void> => {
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
      setSlot(slot, {
        status: "uploading",
        progress: previous ? 100 : 0,
        preview,
      });
      let stored = previous;
      try {
        // A length this browser can't read is let through: the size cap holds.
        // A stored video already passed this.
        const seconds =
          isVideo && !previous ? await readVideoDuration(file) : null;
        if (
          seconds !== null &&
          seconds > COLD_START_VIDEO_MAX_SECONDS + DURATION_LEEWAY_SECONDS
        ) {
          setSlot(slot);
          showToast(
            `That video is ${String(Math.ceil(seconds))} seconds. The limit is ${String(COLD_START_VIDEO_MAX_SECONDS)} seconds.`,
            "error"
          );
          return;
        }
        const body =
          previous?.body ?? (isVideo ? file : await resizeImageFile(file));
        const sendBody = async (): Promise<Id<"_storage">> => {
          const url = await generateUploadUrl();
          const id = (await uploadWithProgress(url, body, (progress) => {
            setSlot(slot, { status: "uploading", progress, preview });
          })) as Id<"_storage">;
          stored = { storageId: id, body };
          return id;
        };
        const check = (id: Id<"_storage">) =>
          checkUpload({
            storageId: id,
            kind: isVideo ? "cold_start_video" : "lot_photo",
          });
        let storageId = previous?.storageId ?? (await sendBody());
        let refusal: string | null;
        try {
          refusal = await check(storageId);
        } catch (error) {
          if (!previous || !isUnusable(error)) throw error;
          // The kept file is gone (the sweep removes unused ones): send it anew.
          stored = undefined;
          storageId = await sendBody();
          refusal = await check(storageId);
        }
        // A refused file never reaches the form; picking again is the way on.
        if (refusal !== null) {
          setSlot(slot);
          showToast(refusal, "error");
          return;
        }
        // Before the draft takes the photo, so its first save has them.
        if (!isVideo) {
          await addPhotoSizes({
            storageId,
            photo: body,
            generateUploadUrl,
            checkUpload,
            record: recordPhotoSizes,
          });
        }
        if (preview) {
          setLocalPreviews((prev) => ({ ...prev, [storageId]: preview }));
        }
        setSlot(slot);
        onUploaded(slot, storageId);
      } catch (error) {
        console.error("Lot upload failed", error);
        setSlot(slot, {
          status: "failed",
          preview,
          file,
          stored: isUnusable(error) ? undefined : stored,
        });
        const limit = getRateLimit(error);
        if (limit) showToast(limit.message, "error");
      }
    },
    [generateUploadUrl, checkUpload, recordPhotoSizes, onUploaded, setSlot]
  );

  // Every upload is tracked until it is registered and on the form, so the
  // wizard can wait for it before "Save and exit" or Send.
  const start = useCallback(
    (slot: UploadSlot, file: File, previous?: StoredFile): Promise<void> => {
      const running = send(slot, file, previous);
      inFlight.current.add(running);
      void running.finally(() => {
        inFlight.current.delete(running);
      });
      return running;
    },
    [send]
  );

  // A picked file always starts afresh, whatever the slot had stored.
  const upload = useCallback(
    (slot: UploadSlot, file: File): Promise<void> => start(slot, file),
    [start]
  );

  const settle = useCallback(async (): Promise<void> => {
    // An upload started while waiting is waited for too.
    while (inFlight.current.size > 0) {
      await Promise.allSettled([...inFlight.current]);
    }
  }, []);

  const retry = useCallback(
    (slot: UploadSlot) => {
      const current = uploads[slot];
      if (current?.status === "failed") {
        void start(slot, current.file, current.stored);
      }
    },
    [uploads, start]
  );

  const failedCount = Object.values(uploads).filter(
    (u) => u.status === "failed"
  ).length;
  const pendingCount = Object.values(uploads).filter(
    (u) => u.status === "uploading"
  ).length;

  return {
    uploads,
    previews: { ...savedPreviews, ...localPreviews },
    upload,
    retry,
    failedCount,
    pendingCount,
    settle,
  };
}
