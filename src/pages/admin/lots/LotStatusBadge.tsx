import { Badge } from "@/components/ui/badge";

/**
 * Status badge for a lot in the admin lots table.
 * @param props - Component props.
 * @param props.status - The lot status.
 * @returns The badge for that status.
 */
export function LotStatusBadge({ status }: { status: string }) {
  switch (status) {
    case "assigned":
      return (
        <Badge className="bg-success/10 text-success border-success/20 font-semibold text-xs">
          Live
        </Badge>
      );
    case "approved":
      return (
        <Badge className="bg-primary/10 text-primary border-primary/20 font-semibold text-xs">
          Approved
        </Badge>
      );
    case "pending_review":
      return (
        <Badge className="bg-warning/10 text-warning border-warning/20 font-semibold text-xs">
          Pending
        </Badge>
      );
    case "draft":
      return (
        <Badge className="bg-muted text-muted-foreground font-semibold text-xs">
          Draft
        </Badge>
      );
    case "under_consideration":
      return (
        <Badge
          variant="outline"
          className="text-muted-foreground font-semibold text-xs"
        >
          Under consideration
        </Badge>
      );
    case "sold":
      return (
        <Badge className="bg-primary/10 text-primary border-primary/20 font-semibold text-xs">
          Sold
        </Badge>
      );
    case "unsold":
      return (
        <Badge className="bg-muted text-muted-foreground font-semibold text-xs">
          Unsold
        </Badge>
      );
    case "rejected":
      return (
        <Badge variant="destructive" className="font-semibold text-xs">
          Rejected
        </Badge>
      );
    default:
      return <Badge variant="outline">{status}</Badge>;
  }
}
