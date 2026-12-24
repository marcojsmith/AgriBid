import { Link } from "react-router-dom";
import { ChevronRight, TriangleAlert } from "lucide-react";

import { Button } from "@/components/ui/button";
import { jobWarnings, type JobHealth } from "@/lib/jobHealth";

/**
 * Warns admins about overdue lots and background jobs that are failing or have
 * stalled. Renders nothing while loading or when all is well.
 *
 * @param props - Component props
 * @param props.data - The health result, or the error from reading it
 * @param props.showLink - Whether to link to the background jobs page
 * @param props.hasFailedLots - Whether that page lists failed lots, which
 *   changes the link text
 * @returns The warning, or null
 */
export function JobHealthAlert({
  data,
  showLink = false,
  hasFailedLots = false,
}: {
  data: JobHealth | Error | undefined;
  showLink?: boolean;
  hasFailedLots?: boolean;
}) {
  const lines = jobWarnings(data);
  if (lines.length === 0) return null;

  return (
    <div
      role="status"
      className="flex items-start gap-2 rounded-md bg-warn-soft px-3 py-2 text-sm text-warn-fg"
    >
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <ul className="space-y-1 font-medium">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        {showLink && (
          <Button
            variant="link"
            asChild
            className="min-h-11 px-0 text-warn-fg underline"
          >
            <Link to="/admin/performance">
              {hasFailedLots ? "See failed lots" : "Background jobs"}
              <ChevronRight aria-hidden="true" className="size-4" />
            </Link>
          </Button>
        )}
      </div>
    </div>
  );
}
