import {
  Clock,
  MoreVertical,
  Eye,
  AlertCircle,
  MapPin,
  Wrench,
} from "lucide-react";
import type { Id } from "convex/_generated/dataModel";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { TableCell, TableRow } from "@/components/ui/table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
import { ConsiderationActions } from "@/components/lot/ConsiderationActions";
import { formatCurrency } from "@/lib/currency";
import { formatSastDate } from "@/lib/dates";
import type { AdminLotSummary } from "@/types/auction";

import { LotStatusBadge } from "./LotStatusBadge";
import { effectiveLotEndTime } from "./lotTime";

/** Row actions shared by {@link LotRow} and the table that renders it. */
export interface LotRowActions {
  handleToggleSelection: (lotId: Id<"lots">, selected: boolean) => void;
  navigate: (to: string) => void | Promise<void>;
  setProvinceLot: (lot: AdminLotSummary) => void;
  setSpecsLot: (lot: AdminLotSummary) => void;
  handleForceEnd: (lot: AdminLotSummary) => void;
}

/** Props for {@link LotRow}. */
interface LotRowProps extends LotRowActions {
  a: AdminLotSummary;
  selectedAuctions: Id<"lots">[];
}

/**
 * One lot in the admin lots table, with its selection box and actions menu.
 * @param props - Component props.
 * @param props.a - The lot to show.
 * @param props.selectedAuctions - Ids of the selected lots.
 * @param props.handleToggleSelection - Selects or deselects the lot.
 * @param props.navigate - Router navigation.
 * @param props.setProvinceLot - Opens the province dialog.
 * @param props.setSpecsLot - Opens the specs dialog.
 * @param props.handleForceEnd - Opens the early-close confirmation.
 * @returns The table row.
 */
export function LotRow({
  a,
  selectedAuctions,
  handleToggleSelection,
  navigate,
  setProvinceLot,
  setSpecsLot,
  handleForceEnd,
}: LotRowProps) {
  return (
    <TableRow className="group hover:bg-muted/20 transition-colors">
      <TableCell>
        <Checkbox
          checked={selectedAuctions.includes(a._id)}
          onCheckedChange={(checked) => {
            handleToggleSelection(a._id, checked as boolean);
          }}
        />
      </TableCell>
      <TableCell>
        <LotStatusBadge status={a.status} />
      </TableCell>
      <TableCell>
        <div className="space-y-0.5">
          <p className="font-bold text-sm leading-tight group-hover:text-primary transition-colors">
            {a.title}
          </p>
          <div className="text-xs font-medium text-muted-foreground flex gap-1 items-center">
            <Badge
              variant="outline"
              className="text-[8px] h-4 py-0 px-1 border-primary/20 text-primary bg-primary/5"
            >
              {a.categoryName}
            </Badge>
            <span>{a.make}</span>
            <span>{a.model}</span>
            <span>•</span>
            <span>{a.year}</span>
          </div>
        </div>
      </TableCell>
      <TableCell>
        <div className="flex flex-col text-xs font-bold font-mono">
          <span className="text-success">{formatCurrency(a.currentPrice)}</span>
          <span className="text-muted-foreground/60 text-[10px]">
            {formatCurrency(a.reservePrice)} (Res)
          </span>
        </div>
      </TableCell>
      <TableCell>
        <div className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
          <Clock className="h-3 w-3" />
          {a.status === "under_consideration" &&
          a.considerationDeadline !== undefined
            ? `Decide by ${formatSastDate(a.considerationDeadline)}`
            : effectiveLotEndTime(a)
              ? new Date(effectiveLotEndTime(a) ?? 0).toLocaleDateString()
              : "—"}
        </div>
      </TableCell>
      <TableCell className="text-right pr-6">
        {a.status === "under_consideration" ? (
          <ConsiderationActions
            lotId={a._id}
            amount={a.currentPrice}
            deadline={a.considerationDeadline}
            layout="inline"
            className="mb-1 justify-end"
          />
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="h-8 w-8">
              <MoreVertical className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="w-48 rounded-md p-2 border"
          >
            <DropdownMenuItem
              onClick={() => navigate(`/auction/${a._id}`)}
              className="rounded-lg font-bold gap-2"
            >
              <Eye className="h-4 w-4" /> View Details
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                setProvinceLot(a);
              }}
              className="rounded-lg font-bold gap-2"
            >
              <MapPin className="h-4 w-4" /> Set Province
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                setSpecsLot(a);
              }}
              className="rounded-lg font-bold gap-2"
            >
              <Wrench className="h-4 w-4" /> Edit Specs
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-destructive font-bold rounded-lg gap-2"
              disabled={a.status !== "assigned"}
              onClick={() => {
                if (a.status === "assigned") handleForceEnd(a);
              }}
            >
              <AlertCircle className="h-4 w-4" /> Force End
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </TableCell>
    </TableRow>
  );
}
