import { Info } from "lucide-react";

import { CheckRow } from "@/components/ds/CheckRow";
import { SegmentedField } from "@/components/ds/SegmentedField";
import { TextField } from "@/components/ds/TextField";
import { formatRandCents } from "@/lib/currency";
import {
  moneyText,
  payoutEstimate,
  type ConditionTicks,
  type PriceField,
  type SellForm,
  type SellSettings,
} from "@/lib/sellForm";

import { CONSIDERATION_WINDOW_MS } from "../../../../convex/constants";

/** The four condition ticks, in order. */
const TICKS: readonly [keyof Omit<ConditionTicks, "notes">, string][] = [
  ["engine", "Engine runs well, no leaks"],
  ["hydraulics", "Hydraulics work"],
  ["tires", "Tyres or tracks have more than half left"],
  ["serviceHistory", "Service records available"],
];

/** Longest "Anything else?" note. */
const MAX_NOTES = 500;

const RESERVE_OPTIONS = [
  { value: "set", label: "Set a reserve" },
  { value: "none", label: "No reserve" },
] as const;

interface PriceStepProps {
  form: SellForm;
  update: (change: Partial<SellForm>) => void;
  /** Errors to show (empty until the seller tries to go on). */
  errors: Partial<Record<PriceField, string>>;
  settings: SellSettings;
}

/**
 * Step 3, Condition and price: what the seller says about the machine (ticks
 * and a note, shown to buyers as "Seller says"), the opening bid and the
 * reserve with its one-line explanation and the payout estimate (hidden for
 * "No reserve").
 *
 * @param props - Component props
 * @param props.form - The form
 * @param props.update - Changes the form
 * @param props.errors - Field errors to show
 * @param props.settings - Commission and VAT for the estimate
 * @returns The step
 */
export function PriceStep({ form, update, errors, settings }: PriceStepProps) {
  const estimate = payoutEstimate(form, settings);
  const hours = String(Math.round(CONSIDERATION_WINDOW_MS / 3_600_000));
  // Kept as typed (tidied), read as whole rands: a pasted "R 400 000.00" is
  // R 400 000, never 40 000 000.
  const money = (field: "openingBid" | "reserve") => (raw: string) => {
    update({ [field]: moneyText(raw) });
  };

  return (
    <>
      <section className="border-t border-border">
        <h2 className="mt-5 mb-1 font-display text-xl font-semibold">
          Condition
        </h2>
        <p className="mt-0 mb-1 text-body text-muted-foreground">
          Tick what&apos;s true. Buyers see it as &ldquo;Seller says&rdquo;.
        </p>
        {TICKS.map(([key, label]) => (
          <CheckRow
            key={key}
            label={label}
            checked={form.condition[key]}
            onChange={(checked) => {
              update({ condition: { ...form.condition, [key]: checked } });
            }}
          />
        ))}
        <div className="mt-3.5 mb-3.5">
          <label
            htmlFor="condition-notes"
            className="mb-1 block text-sm font-semibold"
          >
            Anything else?{" "}
            <span className="text-meta font-normal text-muted-foreground">
              optional
            </span>
          </label>
          <textarea
            id="condition-notes"
            value={form.condition.notes}
            maxLength={MAX_NOTES}
            rows={3}
            onChange={(e) => {
              update({
                condition: { ...form.condition, notes: e.target.value },
              });
            }}
            className="block min-h-[84px] w-full rounded-md border border-foreground bg-card px-3.5 py-3 text-base leading-snug text-foreground outline-none focus:ring-2 focus:ring-ring"
          />
        </div>
      </section>

      <section className="border-t border-border">
        <h2 className="mt-5 mb-1.5 font-display text-xl font-semibold">
          Price
        </h2>
        <TextField
          id="price-opening"
          label="Opening bid"
          value={form.openingBid}
          onChange={money("openingBid")}
          prefix="R"
          inputMode="numeric"
          hint="Bidding starts here."
          error={errors.openingBid}
        />
        <SegmentedField
          label="Reserve"
          options={RESERVE_OPTIONS}
          value={form.hasReserve ? "set" : "none"}
          onChange={(choice) => {
            update({ hasReserve: choice === "set" });
          }}
        />
        {form.hasReserve ? (
          <>
            <TextField
              id="price-reserve"
              label="Reserve price"
              value={form.reserve}
              onChange={money("reserve")}
              prefix="R"
              inputMode="numeric"
              error={errors.reserve}
            />
            <div className="mb-2.5 flex gap-2.5 rounded-md bg-primary-soft p-3">
              <Info
                aria-hidden="true"
                className="mt-0.5 size-5 shrink-0 text-primary"
              />
              <p className="m-0 text-body leading-snug">
                <b className="font-semibold">What is a reserve?</b> The lowest
                price you&apos;ll accept. Buyers don&apos;t see the amount, only
                whether it&apos;s met. If bidding ends below it, you have{" "}
                {hours} hours to accept the top bid or not.
              </p>
            </div>
            {estimate ? (
              <p className="num mt-0 mb-1 text-sm text-muted-foreground">
                {`If it sells at ${formatRandCents(estimate.salePrice)}: commission ${formatRandCents(estimate.commission)} + VAT ${formatRandCents(estimate.vat)}. You receive ${formatRandCents(estimate.payout)}.`}
              </p>
            ) : null}
          </>
        ) : null}
      </section>
    </>
  );
}
