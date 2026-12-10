import { useState } from "react";
import { useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import { ChevronLeft, ChevronRight, FileText } from "lucide-react";

import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import {
  formatAuditAdmin,
  formatAuditTarget,
  humaniseAuditText,
  type AuditCurrentAdmin,
  type AuditLabel,
} from "@/lib/auditLog";

/** Plain-text details longer than this fold into an expandable summary. */
const DETAILS_PREVIEW_LENGTH = 80;

/** Label above a value on phones, where each row stacks and the header is hidden. */
const CELL_LABEL = "md:hidden mr-1 text-muted-foreground";

/**
 * Show a possibly shortened value. The full value stays available to a mouse
 * (tooltip) and to screen readers (hidden text).
 *
 * @param props - Component props
 * @param props.label - The text to show and, when shortened, the full value
 * @returns The value as inline text
 */
function AuditValue({ label }: { label: AuditLabel }) {
  if (label.full === undefined) return <>{label.text}</>;
  return (
    <span title={label.full}>
      <span aria-hidden="true">{label.text}</span>
      <span className="sr-only">{label.full}</span>
    </span>
  );
}

/**
 * Show a row's details so nothing runs off the page. JSON opens as a
 * formatted payload; short text wraps in place; long text shows a preview and
 * opens to the full value.
 *
 * @param props - Component props
 * @param props.details - The stored details string
 * @returns The details cell content
 */
function AuditDetails({ details }: { details?: string | null }) {
  if (!details) return <>—</>;
  let parsed: unknown;
  try {
    parsed = JSON.parse(details);
  } catch {
    parsed = undefined;
  }
  if (parsed !== undefined && typeof parsed === "object" && parsed !== null) {
    return (
      <details>
        <summary className="cursor-pointer text-xs font-medium text-primary hover:underline">
          View payload
        </summary>
        <pre className="mt-2 w-full max-w-full overflow-x-auto whitespace-pre-wrap break-words rounded bg-muted p-2 font-mono text-xs">
          {JSON.stringify(parsed, null, 2)}
        </pre>
      </details>
    );
  }
  if (details.length <= DETAILS_PREVIEW_LENGTH) {
    return <span className="break-words">{details}</span>;
  }
  return (
    <details>
      <summary className="cursor-pointer break-words text-xs">
        {`${details.slice(0, DETAILS_PREVIEW_LENGTH)}…`}
        <span className="sr-only"> (show full details)</span>
      </summary>
      <p className="mt-2 whitespace-pre-wrap break-words">{details}</p>
    </details>
  );
}

interface AuditTabProps {
  /** The signed-in admin, so their own rows show a name instead of an id. */
  currentAdmin?: AuditCurrentAdmin | null;
}

/**
 * Render a table of admin audit logs with pagination controls and a centred loading state.
 * On phones each row stacks into labelled lines instead of scrolling sideways.
 *
 * @param props - Component props
 * @param props.currentAdmin - The signed-in admin, used to show their name
 * @returns A React element that displays a centred loading indicator while logs are fetched, or a card containing the audit logs table with details and pagination controls.
 */
export function AuditTab({ currentAdmin }: AuditTabProps) {
  const [cursorHistory, setCursorHistory] = useState<(string | null)[]>([null]);
  const [currentCursorIndex, setCurrentCursorIndex] = useState(0);

  const result = useQuery(api.admin.getAuditLogs, {
    paginationOpts: {
      numItems: 50,
      cursor: cursorHistory.at(currentCursorIndex) ?? null,
    },
  });

  const logs = result?.page ?? [];
  const totalCount = result?.totalCount ?? 0;
  const isDone = result?.isDone ?? true;

  if (result === undefined) {
    return (
      <div
        role="status"
        aria-label="Loading audit logs"
        className="space-y-6 animate-in fade-in slide-in-from-bottom-4"
      >
        <Card className="border overflow-hidden bg-card/50">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Timestamp</TableHead>
                <TableHead>Admin</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Target</TableHead>
                <TableHead>Details</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {Array.from({ length: 5 }).map((_, i) => (
                <TableRow key={`skeleton-${String(i)}`}>
                  <TableCell>
                    <Skeleton
                      className="h-4 w-24"
                      data-testid="skeleton-timestamp"
                    />
                  </TableCell>
                  <TableCell>
                    <Skeleton
                      className="h-4 w-20"
                      data-testid="skeleton-admin-id"
                    />
                  </TableCell>
                  <TableCell>
                    <Skeleton
                      className="h-4 w-28"
                      data-testid="skeleton-action"
                    />
                  </TableCell>
                  <TableCell>
                    <Skeleton
                      className="h-4 w-32"
                      data-testid="skeleton-target"
                    />
                  </TableCell>
                  <TableCell>
                    <Skeleton
                      className="h-4 w-16"
                      data-testid="skeleton-details"
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4">
      <Card className="border overflow-hidden bg-card/50">
        <div className="flex items-center justify-between gap-2 border-b bg-muted/20 p-4">
          <p className="text-xs font-medium text-muted-foreground">
            Showing {logs.length} of {totalCount} entries
          </p>
          <Button
            variant="outline"
            size="sm"
            className="h-11 px-3 text-xs font-medium md:h-8"
            onClick={() => {
              setCurrentCursorIndex(0);
              setCursorHistory([null]);
            }}
            disabled={currentCursorIndex === 0}
          >
            Reset
          </Button>
        </div>
        <Table className="max-md:block">
          <TableHeader className="max-md:sr-only">
            <TableRow>
              <TableHead>Timestamp</TableHead>
              <TableHead>Admin</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>Target</TableHead>
              <TableHead>Details</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="max-md:block">
            {logs.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="h-32 text-center">
                  <div className="flex flex-col items-center justify-center gap-2 text-muted-foreground">
                    <FileText className="h-8 w-8 opacity-20" />
                    <p className="font-medium text-xs">No audit logs found</p>
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              logs.map((log) => {
                const admin = formatAuditAdmin(log.adminId, currentAdmin);
                const target = formatAuditTarget(log.targetType, log.targetId);
                return (
                  <TableRow
                    key={log._id}
                    className="max-md:flex max-md:flex-col max-md:gap-1 max-md:px-2 max-md:py-3"
                  >
                    <TableCell className="align-top font-mono text-xs text-muted-foreground max-md:px-2 max-md:py-0">
                      {new Date(log.timestamp).toLocaleString()}
                    </TableCell>
                    <TableCell className="align-top text-xs max-md:px-2 max-md:py-0">
                      <span className={CELL_LABEL} aria-hidden="true">
                        Admin
                      </span>
                      <AuditValue label={admin} />
                    </TableCell>
                    <TableCell className="align-top text-xs font-medium max-md:px-2 max-md:py-0">
                      {humaniseAuditText(log.action)}
                    </TableCell>
                    <TableCell className="align-top text-xs max-md:px-2 max-md:py-0">
                      {target === null ? (
                        "—"
                      ) : (
                        <>
                          <span className={CELL_LABEL} aria-hidden="true">
                            Target
                          </span>
                          {target.type}
                          {target.type !== null && target.id !== null && " · "}
                          {target.id !== null && (
                            <span className="font-mono">
                              <AuditValue label={target.id} />
                            </span>
                          )}
                        </>
                      )}
                    </TableCell>
                    <TableCell className="min-w-0 max-w-sm whitespace-normal align-top text-xs text-muted-foreground max-md:max-w-full max-md:px-2 max-md:py-0">
                      <AuditDetails details={log.details} />
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>

        {logs.length > 0 && (
          <div className="flex items-center justify-end gap-2 border-t bg-muted/20 p-4">
            <Button
              variant="outline"
              size="sm"
              className="h-11 gap-1 px-3 text-xs font-medium md:h-8"
              onClick={() => {
                if (currentCursorIndex > 0) {
                  setCurrentCursorIndex(currentCursorIndex - 1);
                }
              }}
              disabled={currentCursorIndex === 0}
            >
              <ChevronLeft className="h-3 w-3" /> Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-11 gap-1 px-3 text-xs font-medium md:h-8"
              onClick={() => {
                if (result.continueCursor) {
                  const newHistory = [
                    ...cursorHistory.slice(0, currentCursorIndex + 1),
                    result.continueCursor,
                  ];
                  setCursorHistory(newHistory);
                  setCurrentCursorIndex(currentCursorIndex + 1);
                }
              }}
              disabled={isDone}
            >
              Next <ChevronRight className="h-3 w-3" />
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}
