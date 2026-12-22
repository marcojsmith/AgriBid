/**
 * Shown by the error boundaries while a reload for a missing page file waits.
 *
 * @returns The status line
 */
export function ReloadPending() {
  return (
    <div
      role="status"
      className="flex min-h-[40vh] items-center justify-center p-4 text-muted-foreground"
    >
      Loading the latest version...
    </div>
  );
}
