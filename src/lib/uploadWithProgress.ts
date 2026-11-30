/**
 * Uploads a file to a Convex upload URL and reports progress, which `fetch`
 * can't do for request bodies. Resolves with the new storage id.
 *
 * @param url - The upload URL from `generateUploadUrl`
 * @param file - The file (or resized blob) to send
 * @param onProgress - Called with 0 to 100 as the bytes go out
 * @returns The storage id
 * @throws Error when the upload fails, is refused or returns no id
 */
export function uploadWithProgress(
  url: string,
  file: Blob,
  onProgress: (percent: number) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    if (file.type) xhr.setRequestHeader("Content-Type", file.type);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(`Upload failed (${String(xhr.status)})`));
        return;
      }
      try {
        const body = JSON.parse(xhr.responseText) as { storageId?: unknown };
        if (typeof body.storageId !== "string") {
          throw new Error("No storage id");
        }
        onProgress(100);
        resolve(body.storageId);
      } catch {
        reject(new Error("Upload failed"));
      }
    };
    xhr.onerror = () => {
      reject(new Error("Upload failed"));
    };
    xhr.send(file);
  });
}
