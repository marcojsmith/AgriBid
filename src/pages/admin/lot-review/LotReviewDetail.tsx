import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation } from "convex/react";
import { api } from "convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { Flag, ShieldCheck } from "lucide-react";
import { toast } from "sonner";

import { PhotoFrame } from "@/components/ds/PhotoFrame";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { formatRand } from "@/lib/currency";
import { formatSastDate } from "@/lib/dates";
import {
  DRIVE_OPTIONS,
  PHOTO_ANGLES,
  PHOTO_ANGLE_LABELS,
  SELLER_TYPE_LABELS,
} from "@/lib/lotSpecs";
import { placeLine } from "@/lib/sellerPage";
import { getErrorMessage } from "@/lib/utils";

import { LotReviewDecision } from "./LotReviewDecision";
import { ReportSummary } from "./ReportSummary";
import { ReviewDeadline } from "./ReviewDeadline";

type LotEvidence = NonNullable<
  FunctionReturnType<typeof api.admin.lots.getReviewLot>
>;
type Settings = FunctionReturnType<typeof api.admin.lots.getReviewSettings>;
type Decision = Parameters<
  Parameters<typeof LotReviewDecision>[0]["onSubmit"]
>[0];
type AddressState =
  | { status: "closed" | "loading" }
  | { status: "loaded"; text: string | null }
  | { status: "error"; message: string };

const formatNumber = new Intl.NumberFormat("en-ZA");

function photoLabel(photos: LotEvidence["photos"], index: number): string {
  const photo = photos.at(index);
  const number = String(index + 1);
  if (!photo?.angle) return `Photo ${number}`;
  const label = PHOTO_ANGLE_LABELS[photo.angle];
  return photos.some(
    (other, otherIndex) => otherIndex !== index && other.angle === photo.angle
  )
    ? `${label} (${number})`
    : label;
}

function ReviewPhotos({
  lot,
  required,
  flagged,
  onFlag,
}: {
  lot: LotEvidence;
  required: number;
  flagged: number[];
  onFlag: (index: number) => void;
}) {
  const photos = lot.photos
    .map((photo, index) => ({
      ...photo,
      index,
      label: photoLabel(lot.photos, index),
    }))
    .sort(
      (a, b) =>
        (a.angle ? PHOTO_ANGLES.indexOf(a.angle) : PHOTO_ANGLES.length) -
        (b.angle ? PHOTO_ANGLES.indexOf(b.angle) : PHOTO_ANGLES.length)
    );
  const [selected, setSelected] = useState(() =>
    photos.findIndex((photo) => photo.angle === "left_side")
  );
  const [enlarged, setEnlarged] = useState<number | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const currentIndex = selected >= 0 && photos.at(selected) ? selected : 0;
  const current = photos.at(currentIndex);
  const fullSize = enlarged === null ? undefined : photos.at(enlarged);
  const showPhoto = (index: number, trigger: HTMLButtonElement) => {
    opener.current = trigger;
    setEnlarged(index);
  };

  return (
    <section aria-labelledby="review-photos" className="min-w-0">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h3 id="review-photos" className="font-semibold">
          Photos
        </h3>
        <p className="num text-sm text-muted-foreground">
          {photos.length} / {required} required
        </p>
      </div>
      {!current && <PhotoFrame alt="No photos for this lot" ratio="16:9" />}
      {current && (
        <div className="mb-2 lg:hidden">
          <button
            type="button"
            aria-label={`Enlarge ${current.label} photo`}
            className="block w-full rounded-lg focus-visible:outline-2 focus-visible:outline-ring"
            onClick={(event) => {
              showPhoto(currentIndex, event.currentTarget);
            }}
          >
            <PhotoFrame
              src={current.url}
              alt={current.label}
              className="aspect-[2/1]"
              eager
            />
          </button>
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold">
              {currentIndex + 1} / {photos.length} · {current.label}
            </p>
            <Button
              variant="ghost"
              size="sm"
              className="min-h-10 px-2 aria-pressed:bg-warning/15 aria-pressed:text-warning"
              aria-pressed={flagged.includes(current.index)}
              onClick={() => {
                onFlag(current.index);
              }}
            >
              <Flag aria-hidden="true" />{" "}
              {flagged.includes(current.index) ? "Flagged" : "Flag photo"}
            </Button>
          </div>
        </div>
      )}
      <ul className="grid grid-cols-4 gap-2 lg:gap-3">
        {photos.map((photo, index) => (
          <li key={photo.index} className="min-w-0">
            <button
              type="button"
              className="w-full rounded-md border border-border p-0.5 text-xs aria-pressed:border-primary aria-pressed:ring-1 aria-pressed:ring-primary focus-visible:outline-2 focus-visible:outline-ring lg:hidden"
              aria-pressed={index === currentIndex}
              onClick={() => {
                setSelected(index);
              }}
            >
              <PhotoFrame
                src={photo.url}
                alt=""
                ratio="16:9"
                className="rounded"
              />
              <span className="block truncate px-0.5">{photo.label}</span>
              {flagged.includes(photo.index) && (
                <span className="sr-only"> (flagged)</span>
              )}
            </button>
            <button
              type="button"
              aria-label={`Enlarge ${photo.label} photo`}
              className="hidden w-full rounded-lg focus-visible:outline-2 focus-visible:outline-ring lg:block"
              onClick={(event) => {
                showPhoto(index, event.currentTarget);
              }}
            >
              <PhotoFrame src={photo.url} alt={photo.label} />
            </button>
            <div className="hidden items-center justify-between gap-1 text-sm font-medium lg:flex">
              <span>{photo.label}</span>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Flag ${photo.label} photo`}
                aria-pressed={flagged.includes(photo.index)}
                className="aria-pressed:bg-warning/15 aria-pressed:text-warning"
                onClick={() => {
                  onFlag(photo.index);
                }}
              >
                <Flag aria-hidden="true" />
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <Dialog
        open={fullSize !== undefined}
        onOpenChange={(open) => {
          if (!open) setEnlarged(null);
        }}
      >
        {fullSize && (
          <DialogContent
            aria-describedby={undefined}
            className="max-h-[90dvh] max-w-full overflow-auto bg-card p-4 sm:max-w-page motion-reduce:animate-none"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              opener.current?.focus();
            }}
          >
            <DialogTitle className="pr-8">{fullSize.label}</DialogTitle>
            <img
              src={fullSize.url}
              alt={fullSize.label}
              className="max-h-[72dvh] w-full rounded-lg object-contain"
            />
            <Button
              variant="outline"
              className="justify-self-end"
              aria-pressed={flagged.includes(fullSize.index)}
              onClick={() => {
                onFlag(fullSize.index);
              }}
            >
              <Flag aria-hidden="true" />{" "}
              {flagged.includes(fullSize.index) ? "Remove flag" : "Flag photo"}
            </Button>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}

function MachineSpecs({ lot }: { lot: LotEvidence }) {
  const specs: [string, string | undefined][] = [
    ["Type", lot.category],
    ["Year", lot.year > 0 ? String(lot.year) : undefined],
    ["Hours", `${formatNumber.format(lot.operatingHours)} hrs`],
    ["Drive", DRIVE_OPTIONS.find(({ value }) => value === lot.drive)?.label],
    [
      "Power",
      lot.powerKw === undefined ? undefined : `${String(lot.powerKw)} kW`,
    ],
    ["Make", lot.make],
    ["Model", lot.model],
    ["Transmission", lot.transmission],
    [
      "Front tread",
      lot.frontTyrePct === undefined
        ? undefined
        : `${String(lot.frontTyrePct)}%`,
    ],
    [
      "Rear tread",
      lot.rearTyrePct === undefined ? undefined : `${String(lot.rearTyrePct)}%`,
    ],
    ["Serial number", lot.serialNumber],
  ];
  return (
    <section
      aria-labelledby="review-specs"
      className="border-t border-border pt-3 lg:col-start-1"
    >
      <h3 id="review-specs" className="mb-2 font-semibold">
        Machine specs
      </h3>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3 xl:grid-cols-5">
        {specs
          .filter(([, value]) => value)
          .map(([label, value]) => (
            <div key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="break-words font-semibold">{value}</dd>
            </div>
          ))}
      </dl>
    </section>
  );
}

function ReviewFacts({ lot }: { lot: LotEvidence }) {
  const readAddress = useMutation(api.admin.lotAddress.getLotCollectionAddress);
  const [address, setAddress] = useState<AddressState>({ status: "closed" });
  const addressPending = useRef(false);
  const { seller, condition } = lot;
  const openAddress = async () => {
    if (addressPending.current) return;
    addressPending.current = true;
    setAddress({ status: "loading" });
    try {
      const result = await readAddress({ lotId: lot._id });
      setAddress({ status: "loaded", text: result?.formatted ?? null });
    } catch (error) {
      setAddress({
        status: "error",
        message: getErrorMessage(error, "Could not read the address."),
      });
    } finally {
      addressPending.current = false;
    }
  };

  return (
    <div className="space-y-3 text-sm lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:border-l lg:border-border lg:pl-6">
      <section
        aria-labelledby="review-pricing"
        className="border-t border-border pt-3 lg:border-t-0 lg:pt-0"
      >
        <h3 id="review-pricing" className="mb-1 text-base font-semibold">
          Pricing
        </h3>
        <dl className="grid grid-cols-2 gap-3">
          <div>
            <dt className="text-muted-foreground">Opening bid</dt>
            <dd className="num text-lg font-bold">
              {formatRand(lot.startingPrice)}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Reserve</dt>
            <dd className="num text-lg font-bold">
              {lot.reservePrice > 0
                ? formatRand(lot.reservePrice)
                : "No reserve"}
            </dd>
          </div>
        </dl>
      </section>
      <section
        aria-labelledby="review-condition"
        className="space-y-1 border-t border-border pt-3"
      >
        <h3 id="review-condition" className="text-base font-semibold">
          Condition
        </h3>
        {condition ? (
          <>
            <p className="text-muted-foreground">Seller says</p>
            <ul className="list-disc space-y-0.5 pl-4">
              <li>
                {condition.engine
                  ? "Engine runs well, no leaks"
                  : "Engine condition unconfirmed"}
              </li>
              <li>
                {condition.hydraulics
                  ? "Hydraulics work"
                  : "Hydraulics unconfirmed"}
              </li>
              <li>
                {condition.tires
                  ? "Tyres have more than half their tread left"
                  : "Tyre condition unconfirmed"}
              </li>
            </ul>
            <p className="text-muted-foreground">
              {condition.serviceHistory
                ? "Service records available"
                : "Service history not supplied"}
            </p>
            {condition.notes && (
              <p className="whitespace-pre-wrap break-words">
                {condition.notes}
              </p>
            )}
          </>
        ) : (
          <p className="text-muted-foreground">
            No condition checklist supplied.
          </p>
        )}
        {lot.description && lot.description !== condition?.notes && (
          <p className="whitespace-pre-wrap break-words">{lot.description}</p>
        )}
      </section>
      <section
        aria-labelledby="review-seller"
        className="space-y-1.5 border-t border-border pt-3"
      >
        <div className="flex items-baseline justify-between gap-2">
          <h3 id="review-seller" className="text-base font-semibold">
            Seller
          </h3>
          <span className="text-xs text-muted-foreground">Admin only</span>
        </div>
        <p className="break-words font-semibold">{seller.name}</p>
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-1 [&>dd]:text-right [&>dd]:font-medium [&>dt]:text-muted-foreground">
          <dt>Seller type</dt>
          <dd>
            {seller.type ? SELLER_TYPE_LABELS[seller.type] : "Unspecified"}
          </dd>
          <dt>VAT status</dt>
          <dd>
            {seller.vatRegistered === undefined
              ? "Unspecified"
              : seller.vatRegistered
                ? "VAT registered"
                : "Not VAT registered"}
          </dd>
          <dt>Earlier lots</dt>
          <dd>
            {seller.earlierLots}
            {seller.earlierLotsCapped && "+"}
          </dd>
          <dt>Public label</dt>
          <dd>{seller.publicLabel}</dd>
        </dl>
        <div className="mt-3 space-y-1.5 border-l-2 border-border pl-3">
          <h4 className="flex items-center gap-2 font-semibold">
            <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />{" "}
            Private collection address
          </h4>
          {address.status === "loaded" ? (
            <>
              <p className="whitespace-pre-wrap break-words">
                {address.text ?? "No collection address available."}
              </p>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setAddress({ status: "closed" });
                }}
              >
                Hide address
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={address.status === "loading"}
              onClick={() => {
                void openAddress();
              }}
            >
              {address.status === "loading"
                ? "Opening address…"
                : "Show address"}
            </Button>
          )}
          {address.status === "error" && (
            <p role="alert" className="text-destructive">
              {address.message}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}

/**
 * Detail view for a pending lot, with decisions tied to the submitted revision.
 * @param root0 - Review properties.
 * @param root0.lot - The lot evidence and submission timestamp.
 * @param root0.settings - Review deadline and photo settings.
 * @param root0.now - Current time in epoch milliseconds.
 * @returns The lot review detail.
 */
export function LotReviewDetail({
  lot,
  settings,
  now,
}: {
  lot: LotEvidence;
  settings: Settings;
  now: number;
}) {
  const navigate = useNavigate();
  const approve = useMutation(api.lots.mutations.lifecycle.approveLot);
  const reject = useMutation(api.lots.mutations.lifecycle.rejectLot);
  const [submittedAt] = useState(lot.submittedAt);
  const [hiddenAt] = useState(lot.hiddenAt);
  const reviewSince = hiddenAt === undefined ? submittedAt : hiddenAt;
  const [flagged, setFlagged] = useState<number[]>([]);
  const [decision, setDecision] = useState<Decision["kind"] | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const opener = useRef<HTMLButtonElement>(null);
  const stale = lot.submittedAt !== submittedAt || lot.hiddenAt !== hiddenAt;
  const flags = flagged.map((index) => photoLabel(lot.photos, index));

  const decide = async (action: Decision) => {
    if (inFlight.current || stale) return;
    inFlight.current = true;
    setBusy(true);
    const args = { lotId: lot._id, submittedAt };
    try {
      if (action.kind === "approve") {
        await approve({
          ...args,
          ...(action.draftAuctionId !== undefined && {
            draftAuctionId: action.draftAuctionId,
          }),
        });
        toast.success(
          action.draftAuctionId
            ? "Lot approved and added to the draft sale"
            : "Lot approved"
        );
      } else {
        const flaggedPhotoAngles = flagged.flatMap((index) => {
          const angle = lot.photos.at(index)?.angle;
          return angle ? [angle] : [];
        });
        await reject({ ...args, reason: action.reason, flaggedPhotoAngles });
        toast.success("Lot returned to the seller");
      }
      void navigate("/admin/lots", { replace: true });
    } catch (error) {
      toast.error(getErrorMessage(error, "Could not save the review."));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  return (
    <article className="pb-16 [&_h2]:font-sans [&_h3]:font-sans [&_h4]:font-sans lg:pb-0">
      <header className="mb-3 flex items-center justify-between gap-3 border-b border-border pb-3 lg:mb-4 lg:pb-4">
        <div className="min-w-0 space-y-1">
          <h2 className="break-words text-title font-bold leading-tight tracking-tight md:text-title-lg">
            {lot.title}
          </h2>
          <p className="text-sm text-muted-foreground">
            {placeLine(lot.location, lot.province ?? null)}
          </p>
          {lot.reports && (
            <p className="text-sm font-semibold text-warning">
              Hidden by reports
            </p>
          )}
          {lot.reports && <ReportSummary reports={lot.reports} />}
          <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground md:text-sm">
            <ReviewDeadline
              submittedAt={reviewSince}
              target={settings.approvalBusinessDays}
              proclaimed={settings.proclaimedHolidays}
              now={now}
              inline
            />
            {reviewSince === null ? (
              hiddenAt === null ? (
                "Hide date unknown"
              ) : (
                "Submission date unknown"
              )
            ) : (
              <span>
                <span aria-hidden="true" className="mr-1">
                  ·
                </span>
                {hiddenAt === undefined ? "Sent" : "Hidden"}{" "}
                {formatSastDate(reviewSince)}
              </span>
            )}
          </div>
        </div>
        <div className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-2 gap-2 border-t border-border bg-background px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:static lg:flex lg:shrink-0 lg:border-0 lg:p-0">
          <Button
            variant="outline"
            disabled={stale || busy}
            onClick={(event) => {
              opener.current = event.currentTarget;
              setDecision("return");
            }}
          >
            Return to seller
          </Button>
          <Button
            disabled={stale || busy}
            onClick={(event) => {
              opener.current = event.currentTarget;
              setDecision("approve");
            }}
          >
            Approve
          </Button>
        </div>
      </header>
      {stale ? (
        <p role="alert" className="py-4 text-sm text-destructive">
          This lot changed. Go back to the queue and reopen it to review the
          current version.
        </p>
      ) : (
        <div
          className={
            "grid gap-3 lg:grid-cols-[minmax(0,2.5fr)_minmax(0,1fr)] lg:items-start lg:gap-x-6"
          }
        >
          <ReviewPhotos
            lot={lot}
            required={settings.minPhotos}
            flagged={flagged}
            onFlag={(index) => {
              setFlagged((current) =>
                current.includes(index)
                  ? current.filter((item) => item !== index)
                  : [...current, index]
              );
            }}
          />
          <ReviewFacts lot={lot} />
          <MachineSpecs lot={lot} />
        </div>
      )}
      {decision && !stale && (
        <LotReviewDecision
          kind={decision}
          title={lot.title}
          flags={flags}
          busy={busy}
          restoreFocus={() => {
            opener.current?.focus();
          }}
          onClose={() => {
            setDecision(null);
          }}
          onSubmit={(action) => {
            void decide(action);
          }}
        />
      )}
    </article>
  );
}
