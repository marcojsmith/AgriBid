/** How long to wait for a file's metadata before giving up (ms). */
const METADATA_TIMEOUT_MS = 10_000;

/**
 * Reads a video file's length from its metadata, in the browser.
 *
 * @param file - The video file
 * @returns The length in seconds, or null when this browser cannot tell (an
 *   unsupported codec, or a recording with no stored length)
 */
export function readVideoDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(file);
    const done = (duration: number | null): void => {
      clearTimeout(timer);
      video.onloadedmetadata = null;
      video.onerror = null;
      video.removeAttribute("src");
      URL.revokeObjectURL(url);
      resolve(duration);
    };
    const timer = setTimeout(() => {
      done(null);
    }, METADATA_TIMEOUT_MS);
    video.onloadedmetadata = () => {
      done(Number.isFinite(video.duration) ? video.duration : null);
    };
    video.onerror = () => {
      done(null);
    };
    video.preload = "metadata";
    video.src = url;
  });
}
