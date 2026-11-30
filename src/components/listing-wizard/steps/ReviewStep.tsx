import { Link } from "react-router-dom";
import { ChevronRight, Loader2 } from "lucide-react";

import { ReadOnlyRow } from "@/components/ds/ReadOnlyRow";
import { Button } from "@/components/ui/button";
import { formatRand } from "@/lib/currency";
import { DRIVE_OPTIONS, SELLER_TYPE_LABELS } from "@/lib/lotSpecs";
import {
  conditionSummary,
  formatPct,
  groupDigits,
  photoRefs,
  placeOf,
  sellerDetailsPath,
  streetOf,
  toNumber,
  type SellForm,
  type SellSettings,
  type SellStep,
  type SellerReadiness,
} from "@/lib/sellForm";

import { SellerGate } from "../SellerGate";

interface ReviewStepProps {
  form: SellForm;
  settings: SellSettings;
  /** Undefined while loading. */
  readiness: SellerReadiness | undefined;
  previews: Record<string, string>;
  /** Opens a step to edit it. */
  goTo: (step: SellStep) => void;
  /** This listing's Sell URL (Account and the ID check come back to it). */
  callbackUrl: string;
  onSend: () => void;
  sending: boolean;
  /** "Send again" for a lot that was not approved. */
  sendLabel: string;
}

/**
 * The review line under the title: "2016 · 4 850 hrs · 4WD · 104 kW".
 *
 * @param form - The form
 * @returns The line
 */
function machineLine(form: SellForm): string {
  const drive = DRIVE_OPTIONS.find((d) => d.value === form.drive)?.label;
  return [
    form.year,
    form.hours === "" ? "" : `${groupDigits(form.hours)} hrs`,
    drive ?? "",
    form.powerKw === "" ? "" : `${form.powerKw} kW`,
  ]
    .filter((part) => part !== "")
    .map((part) => part.replaceAll(" ", " ")) // "104 kW" never splits
    .join(" · ");
}

/**
 * Step 4, Check and send: the machine, each earlier step with Edit, the
 * seller details (read only; seller type and VAT change in Account, the
 * collection address on The machine), then Send for approval. Until the ID
 * check, seller type and VAT are done, the seller-details gate replaces the
 * button.
 *
 * @param props - Component props
 * @param props.form - The form
 * @param props.settings - Approval time and commission
 * @param props.readiness - The seller-details gate
 * @param props.previews - Photo preview URLs
 * @param props.goTo - Opens a step
 * @param props.callbackUrl - This listing's Sell URL
 * @param props.onSend - Sends it for approval
 * @param props.sending - True while sending
 * @param props.sendLabel - The button text
 * @returns The step
 */
export function ReviewStep({
  form,
  settings,
  readiness,
  previews,
  goTo,
  callbackUrl,
  onSend,
  sending,
  sendLabel,
}: ReviewStepProps) {
  const cover = form.photos.front ?? photoRefs(form).at(0);
  const coverUrl = cover ? previews[cover] : undefined;
  const reserve = toNumber(form.reserve) ?? 0;
  const edit = (step: SellStep, what: string) => (
    <button
      type="button"
      onClick={() => {
        goTo(step);
      }}
      aria-label={`Edit ${what}`}
      className="inline-flex min-h-11 items-center pl-2 text-[15px] font-semibold text-primary underline underline-offset-2"
    >
      Edit
    </button>
  );
  const sellerType = readiness?.sellerType
    ? SELLER_TYPE_LABELS[readiness.sellerType]
    : null;
  const sellingAs = [sellerType, readiness?.sellingAs]
    .filter((part): part is string => typeof part === "string" && part !== "")
    .join(" · ");
  const vat =
    readiness?.vatRegistered === true
      ? "Registered"
      : readiness?.vatRegistered === false
        ? "Not registered"
        : "Not set";

  return (
    <>
      <div className="mt-0.5 mb-2 flex items-center gap-3">
        <div className="aspect-[4/3] w-28 shrink-0 overflow-hidden rounded-md bg-muted">
          {coverUrl ? (
            <img
              src={coverUrl}
              alt=""
              className="size-full object-cover dark:brightness-[.92]"
            />
          ) : null}
        </div>
        <div className="min-w-0">
          <b className="block font-display text-[19px] font-semibold">
            {`${form.make} ${form.model}`.trim()}
          </b>
          <small className="num mt-0.5 block text-sm text-muted-foreground">
            {machineLine(form)}
          </small>
          {form.address ? (
            <small className="mt-0.5 block text-sm text-muted-foreground">
              {placeOf(form.address)}
            </small>
          ) : null}
        </div>
      </div>

      <div className="border-b border-border">
        <ReadOnlyRow
          label="Photos"
          value={`${String(photoRefs(form).length)} added`}
          action={edit(1, "photos")}
        />
        <ReadOnlyRow
          label="Condition"
          value={conditionSummary(form.condition)}
          action={edit(3, "condition")}
        />
        <ReadOnlyRow
          label="Opening bid"
          value={
            <span className="num">
              {formatRand(toNumber(form.openingBid) ?? 0)}
            </span>
          }
          action={edit(3, "opening bid")}
        />
        <ReadOnlyRow
          label="Reserve"
          value={
            form.hasReserve && reserve > 0 ? (
              <span className="num">{`${formatRand(reserve)} · only you see it`}</span>
            ) : (
              "No reserve"
            )
          }
          action={edit(3, "reserve")}
        />
      </div>

      <h2 className="mt-4 mb-1.5 font-display text-xl font-semibold">
        Seller details
      </h2>
      <ReadOnlyRow
        label="Selling as"
        value={sellingAs === "" ? "Not set" : sellingAs}
      />
      <ReadOnlyRow label="VAT" value={vat} />
      <ReadOnlyRow
        className="border-b"
        label="Collection address"
        value={form.address ? streetOf(form.address) : "Not set"}
        action={edit(2, "collection address")}
      />
      <p className="mt-2 mb-0 text-sm text-muted-foreground">
        Buyers see the town only. The street address shows after they pay.
      </p>
      <Link
        to={sellerDetailsPath(callbackUrl)}
        className="inline-flex min-h-11 items-center gap-0.5 text-[15px] font-semibold"
      >
        Change in Account
        <ChevronRight aria-hidden="true" className="size-4" />
      </Link>

      {readiness && !readiness.ready ? (
        <SellerGate readiness={readiness} callbackUrl={callbackUrl} />
      ) : (
        <>
          <p className="mt-4 mb-2 text-sm leading-snug text-muted-foreground">
            We check it within {settings.approvalBusinessDays} business days,
            then add it to the next sale. You pay{" "}
            {formatPct(settings.commissionPct)} + VAT commission when it sells.
          </p>
          <Button
            type="button"
            className="w-full text-[15px] font-semibold"
            onClick={onSend}
            disabled={sending || readiness === undefined}
          >
            {sending ? (
              <Loader2 aria-hidden="true" className="animate-spin" />
            ) : null}
            {sendLabel}
          </Button>
        </>
      )}
    </>
  );
}
