import { useRef, useState } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";
import { Link, useParams } from "react-router-dom";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronLeft,
  GripVertical,
  Plus,
  TriangleAlert,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { AdminLayout } from "@/components/admin/AdminLayout";
import { Banner } from "@/components/ds/Banner";
import { PhotoFrame } from "@/components/ds/PhotoFrame";
import { LoadingIndicator } from "@/components/LoadingIndicator";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { formatRand } from "@/lib/currency";
import { useNow } from "@/hooks/useNow";
import { formatSastDate } from "@/lib/dates";
import { cn, getErrorMessage } from "@/lib/utils";

import { MAX_SALE_LOTS } from "../../../convex/constants";
import { PROVINCE_LABELS, isProvince } from "../../../convex/lib/provinces";
import { SaleFields, type SaleBuilderData } from "./auctions/SaleFields";

type Lot = SaleBuilderData["lots"][number];
const lotGrid =
  "lg:grid lg:grid-cols-[4.5rem_minmax(0,1fr)_4rem_8rem_7rem_7rem] lg:items-center lg:gap-2";

function Machine({ lot }: { lot: Pick<Lot, "title" | "location" | "image"> }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <PhotoFrame
        src={lot.image}
        alt={`${lot.title} photo`}
        className="w-14 shrink-0 [&>span]:hidden [&>svg]:size-5"
      />
      <div className="min-w-0">
        <strong className="block break-words text-sm lg:text-base">
          {lot.title}
        </strong>
        {lot.location && (
          <span className="text-meta text-muted-foreground">
            {lot.location}
          </span>
        )}
      </div>
    </div>
  );
}

function PublishGate({
  sale,
  dirty,
  busy,
  publish,
}: {
  sale: SaleBuilderData;
  dirty: boolean;
  busy: boolean;
  publish: () => void;
}) {
  const blockedLots = sale.lots.filter((lot) => lot.issues.length);
  const count =
    sale.issues.length +
    blockedLots.reduce((sum, lot) => sum + lot.issues.length, 0);
  return (
    <section
      aria-labelledby="before-publishing"
      className="space-y-3 border-t pt-4 xl:border-t-0 xl:border-l xl:pt-0 xl:pl-6"
      aria-live="polite"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 id="before-publishing" className="font-sans font-semibold">
          Before publishing
        </h3>
        <Badge
          className={
            count ? "bg-warn-soft text-warn-fg" : "bg-ok-soft text-ok-fg"
          }
        >
          {count
            ? `${String(count)} ${count === 1 ? "issue" : "issues"}`
            : "Ready"}
        </Badge>
      </div>
      {count ? (
        <ul className="space-y-2 text-sm">
          {sale.issues.map((issue) => (
            <li key={issue} className="text-warn-fg">
              {issue}
            </li>
          ))}
          {blockedLots.map((lot) => (
            <li key={lot._id} className="flex gap-2">
              <TriangleAlert
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-warn-fg"
              />
              <div>
                <strong className="text-warn-fg">
                  Lot {lot.lotNumber} needs attention
                </strong>
                <p className="text-muted-foreground">{lot.issues.join(", ")}</p>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="flex items-center gap-2 text-sm font-medium">
          <Check aria-hidden="true" className="size-4 text-ok-fg" /> Photos,
          reserve and collection address checked
        </p>
      )}
      {dirty && (
        <p className="text-sm text-muted-foreground">
          Save the sale details before publishing.
        </p>
      )}
      <Button size="sm" disabled={busy || dirty || count > 0} onClick={publish}>
        Publish sale
      </Button>
    </section>
  );
}

function SaleBuilder({ sale }: { sale?: SaleBuilderData }) {
  const assign = useMutation(
    api.auctions.mutations.assignment.assignLotToAuction
  );
  const addPublished = useMutation(
    api.auctions.mutations.assignment.addLotToPublishedSale
  );
  const unassign = useMutation(api.auctions.mutations.assignment.unassignLot);
  const reorder = useMutation(
    api.auctions.mutations.assignment.reorderDraftLots
  );
  const publish = useMutation(
    api.auctions.mutations.adminCrud.publishAuctionContainer
  );
  const close = useMutation(
    api.auctions.mutations.adminCrud.closeAuctionContainer
  );
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [showPublishedCandidates, setShowPublishedCandidates] = useState(false);
  const [confirm, setConfirm] = useState<Lot | "close" | null>(null);
  const dragged = useRef<Id<"lots"> | null>(null);
  const candidateHeading = useRef<HTMLHeadingElement>(null);
  const draft = sale?.status === "draft";
  const now = useNow();
  const published = sale?.status === "published";
  const open = published && sale.endTime > now;
  const canAssign =
    !!sale &&
    (draft || open) &&
    !sale.capped &&
    sale.lots.length < MAX_SALE_LOTS;
  const showCandidates = canAssign && (draft || showPublishedCandidates);
  const candidates = usePaginatedQuery(
    api.auctions.queries.saleBuilder.listSaleCandidates,
    showCandidates ? {} : "skip",
    { initialNumItems: 20 }
  );

  const run = async (action: () => Promise<unknown>, message: string) => {
    setBusy(true);
    try {
      await action();
      toast.success(message);
    } catch (err) {
      toast.error(getErrorMessage(err, "Could not update the sale."));
    } finally {
      setBusy(false);
    }
  };

  const move = (lotId: Id<"lots">, to: number) => {
    if (
      !sale ||
      !draft ||
      busy ||
      sale.capped ||
      to < 0 ||
      to >= sale.lots.length
    )
      return;
    const lotIds = sale.lots.map((lot) => lot._id);
    const from = lotIds.indexOf(lotId);
    if (from === -1 || from === to) return;
    lotIds.splice(from, 1);
    lotIds.splice(to, 0, lotId);
    void run(() => reorder({ auctionId: sale._id, lotIds }), "Lot order saved");
  };

  const controlsLocked = busy || !!sale?.capped;
  const lots = sale?.lots ?? [];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 md:-mt-4">
        <Button asChild variant="ghost" size="sm" className="-ml-2 md:h-6">
          <Link to="/admin/auctions">
            <ChevronLeft aria-hidden="true" />
            Auctions
          </Link>
        </Button>
      </div>
      <div className="mb-4 mt-2 flex flex-wrap items-center justify-between gap-2 border-b pb-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="break-words font-sans text-title font-semibold md:text-title-lg tracking-tight">
            {sale?.title ?? "Sale details"}
          </h2>
          {sale && (
            <Badge
              variant="outline"
              className={cn("capitalize", published && "bg-ok-soft text-ok-fg")}
            >
              {sale.status}
            </Badge>
          )}
        </div>
        <Button
          type="submit"
          form="sale-details"
          size="sm"
          variant={sale ? "outline" : "default"}
          disabled={busy}
        >
          {sale ? (draft ? "Save draft" : "Save changes") : "Create draft"}
        </Button>
      </div>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(16rem,29%)] xl:gap-8">
        <SaleFields
          sale={sale}
          busy={busy}
          onBusyChange={setBusy}
          onDirtyChange={setDirty}
        />
        {sale && draft && (
          <PublishGate
            sale={sale}
            busy={busy}
            dirty={dirty}
            publish={() => {
              void run(
                () => publish({ auctionId: sale._id }),
                "Sale published"
              );
            }}
          />
        )}
        {sale && published && (
          <Banner kind="ok">
            Sale published
            <span className="block text-sm font-normal">
              {sale.startTime > now
                ? `Bidding opens ${formatSastDate(sale.startTime)}.`
                : sale.endTime > now
                  ? `Bidding closes ${formatSastDate(sale.endTime)}.`
                  : "The sale window has ended."}
            </span>
          </Banner>
        )}
      </div>

      {sale && (
        <>
          <section aria-labelledby="sale-lots" className="mt-6">
            <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 id="sale-lots" className="font-sans font-semibold">
                  Lots in this sale{" "}
                  <span className="ml-1 text-sm tabular-nums text-muted-foreground">
                    {lots.length}
                    {sale.capped ? "+" : ""}
                  </span>
                </h3>
                {draft && (
                  <p className="text-sm text-muted-foreground">
                    Drag to reorder, or use the arrows.
                  </p>
                )}
              </div>
              {canAssign && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  aria-controls="approved-lots"
                  aria-expanded={draft ? undefined : showCandidates}
                  onClick={() => {
                    if (draft) {
                      candidateHeading.current?.focus();
                      candidateHeading.current?.scrollIntoView({
                        block: "nearest",
                      });
                    } else {
                      setShowPublishedCandidates((current) => !current);
                    }
                  }}
                >
                  <Plus aria-hidden="true" />
                  {draft ? "Add approved lots" : "Add lot"}
                </Button>
              )}
            </div>
            {sale.capped && (
              <p className="py-2 text-sm text-muted-foreground">
                Showing the first {MAX_SALE_LOTS} lots.
              </p>
            )}
            {lots.length === 0 ? (
              <p className="border-y py-4 text-sm text-muted-foreground">
                No lots in this sale.
              </p>
            ) : (
              <>
                <div
                  aria-hidden="true"
                  className={`${lotGrid} hidden border-t py-2 text-xs font-medium text-muted-foreground`}
                >
                  <span>Lot no.</span>
                  <span>Machine</span>
                  <span>Photos</span>
                  <span>Reserve</span>
                  <span>Province</span>
                </div>
                <ol className="divide-y border-y">
                  {lots.map((lot, index) => (
                    <li
                      key={lot._id}
                      className={cn(
                        lotGrid,
                        "grid grid-cols-3 gap-x-2 gap-y-2 py-2 max-lg:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)]"
                      )}
                      onDragOver={(event) => {
                        if (draft && !controlsLocked) event.preventDefault();
                      }}
                      onDrop={(event) => {
                        event.preventDefault();
                        if (dragged.current) move(dragged.current, index);
                        dragged.current = null;
                      }}
                    >
                      <div className="flex items-center gap-1 text-sm font-semibold">
                        {draft && (
                          <span
                            aria-hidden="true"
                            draggable={!controlsLocked}
                            className="hidden cursor-grab lg:block"
                            onDragStart={(event) => {
                              dragged.current = lot._id;
                              event.dataTransfer.setData("text/plain", lot._id);
                              event.dataTransfer.effectAllowed = "move";
                            }}
                            onDragEnd={() => {
                              dragged.current = null;
                            }}
                          >
                            <GripVertical className="size-4 text-muted-foreground" />
                          </span>
                        )}
                        {lot.lotNumber === undefined
                          ? "Unnumbered"
                          : `Lot ${String(lot.lotNumber)}`}
                      </div>
                      <div className="max-lg:col-span-2">
                        <Machine lot={lot} />
                      </div>
                      <div
                        className={cn(
                          "text-meta tabular-nums",
                          draft &&
                            lot.photoCount < sale.minPhotos &&
                            "text-warn-fg"
                        )}
                      >
                        <span className="block text-xs text-muted-foreground lg:sr-only">
                          Photos{" "}
                        </span>
                        {lot.photoCount} / {sale.minPhotos}
                      </div>
                      <div className="text-meta">
                        <span className="block text-xs text-muted-foreground lg:sr-only">
                          Reserve{" "}
                        </span>
                        {lot.reservePrice === 0
                          ? "No reserve"
                          : formatRand(lot.reservePrice)}
                      </div>
                      <div className="text-meta">
                        <span className="block text-xs text-muted-foreground lg:sr-only">
                          Province{" "}
                        </span>
                        {isProvince(lot.province)
                          ? PROVINCE_LABELS[lot.province]
                          : "Missing"}
                      </div>
                      <div className="flex flex-wrap items-center justify-end max-lg:col-span-3">
                        {draft && (
                          <>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="aria-disabled:opacity-40 md:size-8"
                              aria-label={`Move ${lot.title} up`}
                              aria-disabled={controlsLocked || index === 0}
                              onClick={() => {
                                move(lot._id, index - 1);
                              }}
                            >
                              <ArrowUp aria-hidden="true" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="aria-disabled:opacity-40 md:size-8"
                              aria-label={`Move ${lot.title} down`}
                              aria-disabled={
                                controlsLocked || index === lots.length - 1
                              }
                              onClick={() => {
                                move(lot._id, index + 1);
                              }}
                            >
                              <ArrowDown aria-hidden="true" />
                            </Button>
                          </>
                        )}
                        {(draft || open) && lot.assigned && !lot.hasBids && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="md:size-8"
                            disabled={busy}
                            aria-label={`Remove ${lot.title} from sale`}
                            onClick={() => {
                              setConfirm(lot);
                            }}
                          >
                            <X aria-hidden="true" />
                          </Button>
                        )}
                        {draft && lot.issues.length > 0 && (
                          <Button
                            asChild
                            variant="link"
                            size="sm"
                            className="px-1"
                          >
                            <Link
                              aria-label={`Fix lot: ${lot.title}`}
                              to={`/admin/lots?view=all&lotId=${lot._id}`}
                            >
                              Fix lot
                            </Link>
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              </>
            )}
          </section>
          {showCandidates && (
            <section
              id="approved-lots"
              aria-labelledby="approved-title"
              className="mt-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                <h3
                  id="approved-title"
                  tabIndex={-1}
                  ref={candidateHeading}
                  className="font-sans font-semibold"
                >
                  Approved lots
                </h3>
                <span className="text-sm text-muted-foreground">
                  Waiting for a sale
                </span>
              </div>
              {candidates.status === "LoadingFirstPage" && <LoadingIndicator />}
              {candidates.status === "Exhausted" &&
                candidates.results.length === 0 && (
                  <p className="py-4 text-sm text-muted-foreground">
                    No approved lots waiting for a sale.
                  </p>
                )}
              <ul className="divide-y border-b empty:border-0">
                {candidates.results.map((lot) => (
                  <li
                    key={lot._id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                  >
                    <div className="min-w-0">
                      <Machine lot={lot} />
                      {published && lot.issues.length > 0 && (
                        <p className="mt-1 text-sm text-warn-fg">
                          {lot.issues.join(", ")}
                        </p>
                      )}
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy || (published && lot.issues.length > 0)}
                      aria-label={`Add ${lot.title} to sale`}
                      onClick={() => {
                        void run(
                          () =>
                            (draft ? assign : addPublished)({
                              auctionId: sale._id,
                              lotId: lot._id,
                            }),
                          "Lot added to sale"
                        );
                      }}
                    >
                      Add to sale
                    </Button>
                  </li>
                ))}
              </ul>
              {(candidates.status === "CanLoadMore" ||
                candidates.status === "LoadingMore") && (
                <Button
                  className="mt-3"
                  variant="outline"
                  size="sm"
                  disabled={candidates.status === "LoadingMore"}
                  onClick={() => {
                    candidates.loadMore(20);
                  }}
                >
                  {candidates.status === "LoadingMore"
                    ? "Loading…"
                    : "More approved lots"}
                </Button>
              )}
            </section>
          )}
          {published && sale.startTime <= now && (
            <div className="mt-6 border-t pt-4">
              <Button
                variant="outline"
                size="sm"
                disabled={controlsLocked}
                onClick={() => {
                  setConfirm("close");
                }}
              >
                Close sale
              </Button>
            </div>
          )}
          <AlertDialog
            open={confirm !== null}
            onOpenChange={(isOpen) => {
              if (!isOpen) setConfirm(null);
            }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {confirm === "close"
                    ? "Close this sale?"
                    : `Remove ${confirm?.title ?? "lot"}?`}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {confirm === "close"
                    ? "This ends bidding and settles the assigned lots."
                    : draft
                      ? "The lot returns to Approved lots and the draft numbers update."
                      : "The lot returns to Approved lots. Its published number stays unused."}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => {
                    if (confirm === "close")
                      void run(
                        () => close({ auctionId: sale._id }),
                        "Sale closed"
                      );
                    else if (confirm)
                      void run(
                        () =>
                          unassign({ lotId: confirm._id, auctionId: sale._id }),
                        "Lot removed"
                      );
                  }}
                >
                  {confirm === "close" ? "Close sale" : "Remove lot"}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}
    </>
  );
}

/**
 * Opens a new sale or the builder for an existing sale.
 * @returns The requested sale screen.
 */
export default function AdminAuctionDetail() {
  const { id } = useParams<{ id: string }>();
  const isNew = id === "new";
  const sale = useQuery(
    api.auctions.queries.saleBuilder.getSaleBuilder,
    id && !isNew ? { auctionId: id as Id<"auctions"> } : "skip"
  );

  return (
    <AdminLayout
      compact
      title={isNew ? "New sale" : "Sale builder"}
      headerAction={
        isNew ? undefined : (
          <Button asChild variant="outline" size="sm">
            <Link to="/admin/auctions/new">New sale</Link>
          </Button>
        )
      }
    >
      {isNew ? (
        <SaleBuilder key="new" />
      ) : sale === undefined ? (
        <LoadingIndicator />
      ) : sale === null ? (
        <p>
          Sale not found.{" "}
          <Link to="/admin/auctions" className="underline">
            Back to Auctions
          </Link>
        </p>
      ) : (
        <SaleBuilder key={sale._id} sale={sale} />
      )}
    </AdminLayout>
  );
}
