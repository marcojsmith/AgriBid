/** How long the file stays readable for the browser to take it. */
const KEEP_MS = 60_000;

/**
 * Hands CSV text to the browser as a file download.
 *
 * @param filename - The name to save under
 * @param parts - The pages of CSV, in order
 */
export function saveCsvFile(filename: string, parts: string[]): void {
  const url = URL.createObjectURL(
    new Blob(parts, { type: "text/csv;charset=utf-8" })
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, KEEP_MS);
}
