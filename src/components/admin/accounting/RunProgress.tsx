/**
 * A moving bar with a count. The total isn't known, so there is no percentage.
 *
 * @param props - Component props
 * @param props.text - What has been read so far
 * @returns The progress block
 */
export function RunProgress({ text }: { text: string }) {
  return (
    <div role="status" className="w-full">
      <div
        aria-hidden="true"
        className="my-1.5 h-1 overflow-hidden rounded bg-muted"
      >
        <div className="h-full w-full bg-primary motion-safe:animate-pulse" />
      </div>
      <p className="num text-sm font-semibold">{text}</p>
    </div>
  );
}
