import { AlertTriangle } from "lucide-react";

/**
 * A refused request, at the top of its dialog.
 *
 * @param props - Component props
 * @param props.message - What went wrong; nothing is shown for null
 * @returns The alert
 */
export function ErrorNote({ message }: { message: string | null }) {
  if (message === null) return null;
  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-md bg-urgent-soft px-3 py-2.5 text-body font-semibold text-urgent-fg"
    >
      <AlertTriangle
        aria-hidden="true"
        className="mt-0.5 size-[18px] shrink-0"
      />
      <span>{message}</span>
    </div>
  );
}
