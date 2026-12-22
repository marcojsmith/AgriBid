/**
 * Content checks for lot photos, cold start videos, condition reports and
 * sale banners. The type is read from the file's leading bytes. The stored
 * Content-Type comes from the client and is served back with the file, so it
 * must agree with the family too.
 */

import {
  COLD_START_VIDEO_MAX_BYTES,
  MAX_CONDITION_REPORT_BYTES,
  MAX_LOT_IMAGE_BYTES,
} from "../constants";
import { sniffDocumentType } from "./documentSniff";
import type { UploadKind } from "./uploads";

/** A kind of file that is checked here (ticket photos are checked on upload). */
export type CheckedKind = Exclude<UploadKind, "ticket_photo">;

/** How many leading bytes {@link contentRefusal} needs. */
export const SNIFF_BYTES = 12;

/** QuickTime files older than MP4 start with one of these boxes, not `ftyp`. */
const QUICKTIME_BOXES: readonly string[] = [
  "moov",
  "mdat",
  "wide",
  "free",
  "skip",
  "pnot",
];

/** `ftyp` brands of still images, which share the video container. */
const STILL_BRANDS: readonly string[] = [
  "heic",
  "heix",
  "heim",
  "heis",
  "mif1",
  "msf1",
  "heif",
  "avif",
  "avis",
];

const IMAGE_DECLARED = /^image\/(jpeg|pjpeg|png|webp|heic|heif)(-sequence)?$/;

/** What each kind accepts. */
const RULES: Record<
  CheckedKind,
  {
    family: "image" | "video" | "pdf";
    maxBytes: number;
    wrong: string;
    /** Image types accepted, when not all of them. */
    only?: readonly string[];
  }
> = {
  lot_photo: {
    family: "image",
    maxBytes: MAX_LOT_IMAGE_BYTES,
    wrong:
      "That file isn't a photo we can use. Choose a JPG, PNG, WebP or HEIC photo.",
  },
  sale_banner: {
    family: "image",
    maxBytes: MAX_LOT_IMAGE_BYTES,
    wrong: "That file isn't an image we can use. Choose a JPG, PNG or WebP.",
    // The banner is shown as uploaded, and most browsers can't show HEIC.
    only: ["image/jpeg", "image/png", "image/webp"],
  },
  cold_start_video: {
    family: "video",
    maxBytes: COLD_START_VIDEO_MAX_BYTES,
    wrong: "That file isn't a video we can use. Choose an MP4, MOV or WebM.",
  },
  condition_report: {
    family: "pdf",
    maxBytes: MAX_CONDITION_REPORT_BYTES,
    wrong: "The condition report must be a PDF.",
  },
};

/**
 * Whether the bytes start like an MP4, MOV, 3GP or WebM video.
 *
 * @param head - The file's first {@link SNIFF_BYTES} bytes.
 * @returns True for a video container.
 */
function isVideo(head: Uint8Array): boolean {
  // EBML: WebM and Matroska.
  if ([0x1a, 0x45, 0xdf, 0xa3].every((byte, i) => head[i] === byte)) {
    return true;
  }
  const box = String.fromCharCode(...head.subarray(4, 8));
  if (QUICKTIME_BOXES.includes(box)) return true;
  if (box !== "ftyp" || head.length < SNIFF_BYTES) return false;
  return !STILL_BRANDS.includes(String.fromCharCode(...head.subarray(8, 12)));
}

/**
 * Refuses a file on what `_storage` knows about it, before its bytes are read.
 *
 * @param kind - What the file is for.
 * @param size - The stored size in bytes.
 * @param declared - The stored Content-Type, if any.
 * @returns The message to show, or null when the file may be read.
 */
export function metadataRefusal(
  kind: CheckedKind,
  size: number,
  declared: string | undefined
): string | null {
  const { family, maxBytes, wrong } = RULES[kind];
  if (size > maxBytes) {
    return `That file is too large. The limit is ${String(maxBytes / (1024 * 1024))} MB.`;
  }
  if (family === "video") {
    return declared?.startsWith("video/") ? null : wrong;
  }
  if (declared === undefined) return null;
  const agrees =
    family === "image"
      ? IMAGE_DECLARED.test(declared)
      : declared === "application/pdf";
  return agrees ? null : wrong;
}

/**
 * Refuses a file whose leading bytes are not an allowed format for its kind.
 *
 * @param kind - What the file is for.
 * @param head - The file's first {@link SNIFF_BYTES} bytes.
 * @returns The message to show, or null when the contents are allowed.
 */
export function contentRefusal(
  kind: CheckedKind,
  head: Uint8Array
): string | null {
  const { family, wrong, only } = RULES[kind];
  const type = sniffDocumentType(head);
  const allowed =
    family === "video"
      ? isVideo(head)
      : family === "pdf"
        ? type === "application/pdf"
        : type !== null &&
          type !== "application/pdf" &&
          (only?.includes(type) ?? true);
  return allowed ? null : wrong;
}
