/**
 * Shows the number and distinct reasons of pending reports for a hidden lot.
 * @param props - Summary to display.
 * @param props.reports - Count and reasons from the bounded report lookup.
 * @param props.reports.count
 * @param props.reports.reasons
 * @returns A compact report summary.
 */
export function ReportSummary({
  reports,
}: {
  reports: { count: number; reasons: string[] };
}) {
  const count = reports.count > 100 ? "100+" : String(reports.count);
  const reasons = reports.reasons
    .map((reason) => reason.charAt(0).toUpperCase() + reason.slice(1))
    .join(", ");
  return (
    <p className="text-sm text-warning">
      {count} {reports.count === 1 ? "report" : "reports"}
      {reasons && ` · ${reasons}`}
    </p>
  );
}
