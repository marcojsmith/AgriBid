import { SegmentedField } from "@/components/ds/SegmentedField";
import { SelectField } from "@/components/ds/SelectField";
import { TextField } from "@/components/ds/TextField";
import { DRIVE_OPTIONS, MAX_SPEC_TEXT_LENGTH } from "@/lib/lotSpecs";
import {
  digitsOnly,
  groupDigits,
  type KnownAddress,
  type MachineField,
  type SellForm,
} from "@/lib/sellForm";

import { AddressPicker } from "../AddressPicker";

/** Common transmissions; a saved value that isn't listed is kept as an option. */
const TRANSMISSIONS = [
  "Manual",
  "Synchro shuttle",
  "Power shuttle",
  "Semi-powershift",
  "Full powershift",
  "CVT",
  "Hydrostatic",
] as const;

/** Two fields side by side (also on a phone). */
const TWO = "grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2.5";

interface MachineStepProps {
  form: SellForm;
  update: (change: Partial<SellForm>) => void;
  /** Errors to show (empty until the seller tries to go on). */
  errors: Partial<Record<MachineField, string>>;
  categories: readonly { _id: string; name: string }[];
  addresses: readonly KnownAddress[] | undefined;
}

/**
 * Step 2, The machine: type, make, model, year, hours and where it stands
 * (required), then "More details" that buyers ask for (all optional). The
 * title is built from make and model ("Shown as: New Holland T6070").
 *
 * @param props - Component props
 * @param props.form - The form
 * @param props.update - Changes the form
 * @param props.errors - Field errors to show
 * @param props.categories - Machine types
 * @param props.addresses - Addresses used before
 * @returns The step
 */
export function MachineStep({
  form,
  update,
  errors,
  categories,
  addresses,
}: MachineStepProps) {
  const title = `${form.make.trim()} ${form.model.trim()}`.trim();
  const transmissions =
    form.transmission !== "" &&
    !(TRANSMISSIONS as readonly string[]).includes(form.transmission)
      ? [form.transmission, ...TRANSMISSIONS]
      : TRANSMISSIONS;
  const number = (field: keyof SellForm, max: number) => (raw: string) => {
    update({ [field]: digitsOnly(raw).slice(0, max) });
  };

  return (
    <>
      <SelectField
        id="machine-type"
        label="Type"
        value={form.categoryId}
        onChange={(categoryId) => {
          update({ categoryId });
        }}
        options={categories.map((c) => ({ value: c._id, label: c.name }))}
        placeholder="Choose the type"
        error={errors.categoryId}
      />
      <TextField
        id="machine-make"
        label="Make"
        value={form.make}
        onChange={(make) => {
          update({ make });
        }}
        maxLength={MAX_SPEC_TEXT_LENGTH}
        error={errors.make}
      />
      <TextField
        id="machine-model"
        label="Model"
        value={form.model}
        onChange={(model) => {
          update({ model });
        }}
        maxLength={MAX_SPEC_TEXT_LENGTH}
        hint={
          form.make.trim() && form.model.trim()
            ? `Shown as: ${title}`
            : undefined
        }
        error={errors.model}
      />
      <div className={TWO}>
        <TextField
          id="machine-year"
          label="Year"
          value={form.year}
          onChange={number("year", 4)}
          inputMode="numeric"
          error={errors.year}
        />
        <TextField
          id="machine-hours"
          label="Hours on the meter"
          value={groupDigits(form.hours)}
          onChange={number("hours", 7)}
          inputMode="numeric"
          suffix="hrs"
          error={errors.hours}
        />
      </div>

      <AddressPicker
        value={form.address}
        onChange={(address) => {
          update({ address });
        }}
        known={addresses}
        error={errors.address}
      />

      <h2 className="mt-6 mb-1 font-display text-xl font-semibold">
        More details
      </h2>
      <p className="mt-0 mb-2.5 text-body text-muted-foreground">
        Buyers ask for these. Skip any you don&apos;t know.
      </p>
      <SegmentedField
        label="Drive"
        optional
        options={DRIVE_OPTIONS}
        value={form.drive}
        onChange={(drive) => {
          update({ drive });
        }}
        onClear={() => {
          update({ drive: undefined });
        }}
      />
      <TextField
        id="machine-power"
        label="Power"
        optional
        value={form.powerKw}
        onChange={number("powerKw", 4)}
        inputMode="numeric"
        suffix="kW"
        error={errors.powerKw}
      />
      <SelectField
        id="machine-transmission"
        label="Transmission"
        optional
        value={form.transmission}
        onChange={(transmission) => {
          update({ transmission });
        }}
        options={transmissions.map((t) => ({ value: t, label: t }))}
        placeholder="Choose"
        error={errors.transmission}
      />
      <div className={TWO}>
        <TextField
          id="machine-front-tyres"
          label="Front tyres left"
          optional
          value={form.frontTyrePct}
          onChange={number("frontTyrePct", 3)}
          inputMode="numeric"
          suffix="%"
          error={errors.frontTyrePct}
        />
        <TextField
          id="machine-rear-tyres"
          label="Rear tyres left"
          optional
          value={form.rearTyrePct}
          onChange={number("rearTyrePct", 3)}
          inputMode="numeric"
          suffix="%"
          error={errors.rearTyrePct}
        />
      </div>
      <TextField
        id="machine-serial"
        label="Serial number"
        optional
        value={form.serialNumber}
        onChange={(serialNumber) => {
          update({ serialNumber });
        }}
        maxLength={MAX_SPEC_TEXT_LENGTH}
        error={errors.serialNumber}
      />
    </>
  );
}
