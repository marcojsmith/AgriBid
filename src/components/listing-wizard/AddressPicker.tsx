import { useState } from "react";
import { AlertTriangle } from "lucide-react";

import { SelectField } from "@/components/ds/SelectField";
import { TextField } from "@/components/ds/TextField";
import { PROVINCES, PROVINCE_LABELS, isProvince } from "@/lib/provinces";
import {
  placeOf,
  type CollectionAddress,
  type KnownAddress,
} from "@/lib/sellForm";
import { cn } from "@/lib/utils";

/** Longest street line and town the server takes (`convex/lib/lotAddress`). */
const MAX_LINE = 200;
const MAX_TOWN = 80;

/** The new-address fields as typed. */
interface Draft {
  line: string;
  town: string;
  postalCode: string;
  province: string;
}

/**
 * Comparison key for an address (case, spacing and punctuation ignored).
 *
 * @param address - The address
 * @returns The key
 */
function keyOf(address: CollectionAddress): string {
  return [
    address.line,
    address.town,
    address.postalCode ?? "",
    address.province,
  ]
    .join("|")
    .toLowerCase()
    .replace(/[\s.,]+/g, " ")
    .trim();
}

/**
 * The typed fields as an address, when they are complete and valid.
 *
 * @param draft - The typed fields
 * @returns The address, or null
 */
function toAddress(draft: Draft): CollectionAddress | null {
  const line = draft.line.trim();
  const town = draft.town.trim();
  const postalCode = draft.postalCode.trim();
  if (line === "" || line.length > MAX_LINE) return null;
  if (town === "" || town.length > MAX_TOWN) return null;
  if (postalCode !== "" && !/^\d{4}$/.test(postalCode)) return null;
  if (!isProvince(draft.province)) return null;
  return {
    line,
    town,
    ...(postalCode !== "" && { postalCode }),
    province: draft.province,
  };
}

/**
 * A known address as a complete address (lot addresses only; the Account
 * address is free text with no town or province).
 *
 * @param known - The picker entry
 * @returns The address, or null for the Account address
 */
function knownToAddress(known: KnownAddress): CollectionAddress | null {
  if (known.town === null || known.province === null) return null;
  return {
    line: known.line,
    town: known.town,
    ...(known.postalCode !== null && { postalCode: known.postalCode }),
    province: known.province,
  };
}

interface AddressPickerProps {
  /** The lot's address, or null when not chosen yet. */
  value: CollectionAddress | null;
  onChange: (address: CollectionAddress | null) => void;
  /** Addresses used before (`sell.getMyCollectionAddresses`). */
  known: readonly KnownAddress[] | undefined;
  /** Shown when the step is checked and no address is chosen. */
  error?: string;
}

/**
 * "Stands at": where this lot's machine is collected from. Once chosen it
 * shows the town and province with "Change". Otherwise the seller picks an
 * address used before (earlier lots, the Account address) or types a new one;
 * the Account address needs its town and province added. Buyers see the town
 * only; the street shows after they pay.
 *
 * @param props - Component props
 * @param props.value - The chosen address
 * @param props.onChange - Called with the address (null while incomplete)
 * @param props.known - Earlier addresses
 * @param props.error - Error text
 * @returns The picker
 */
export function AddressPicker({
  value,
  onChange,
  known,
  error,
}: AddressPickerProps) {
  const [open, setOpen] = useState(value === null);
  const options = known ?? [];
  const matching = value
    ? options.findIndex((k) => {
        const address = knownToAddress(k);
        return address !== null && keyOf(address) === keyOf(value);
      })
    : -1;
  const [choice, setChoice] = useState<number | "new">(
    matching >= 0 ? matching : value ? "new" : options.length > 0 ? -1 : "new"
  );
  const [fields, setFields] = useState<Draft>({
    line: value?.line ?? "",
    town: value?.town ?? "",
    postalCode: value?.postalCode ?? "",
    province: value?.province ?? "",
  });

  if (!open && value) {
    return (
      <div className="mt-2 mb-3.5 border-b border-border pb-2">
        <p className="m-0 text-sm text-muted-foreground">Stands at</p>
        <p className="m-0 text-base font-medium">{placeOf(value)}</p>
        <button
          type="button"
          onClick={() => {
            setOpen(true);
          }}
          className="inline-flex min-h-11 items-center text-[15px] font-semibold text-primary underline underline-offset-2"
        >
          Change where it stands
        </button>
      </div>
    );
  }

  const choose = (next: number | "new") => {
    setChoice(next);
    const entry = typeof next === "number" ? options.at(next) : undefined;
    const address = entry ? knownToAddress(entry) : null;
    if (address) {
      onChange(address);
      setOpen(false);
      return;
    }
    const typed: Draft = entry
      ? { line: entry.line, town: "", postalCode: "", province: "" }
      : { line: "", town: "", postalCode: "", province: "" };
    setFields(typed);
    onChange(toAddress(typed));
  };

  const edit = (patch: Partial<Draft>) => {
    const next = { ...fields, ...patch };
    setFields(next);
    onChange(toAddress(next));
  };

  const showFields =
    choice === "new" ||
    (typeof choice === "number" && options.at(choice)?.source === "account");
  const postalError =
    fields.postalCode.trim() !== "" && !/^\d{4}$/.test(fields.postalCode.trim())
      ? "The postal code must be 4 digits."
      : undefined;

  return (
    <fieldset
      className="mt-2 mb-3.5 border-0 p-0"
      data-invalid={error ? "true" : undefined}
    >
      <legend className="mb-1 text-sm font-semibold">
        Where does the machine stand?
      </legend>
      {options.length > 0 ? (
        <div role="radiogroup" aria-label="Where it stands">
          {options.map((entry, i) => (
            <RadioRow
              key={`${entry.source}-${entry.formatted}`}
              checked={choice === i}
              onSelect={() => {
                choose(i);
              }}
              label={entry.formatted}
              note={entry.source === "account" ? "From Account" : undefined}
            />
          ))}
          <RadioRow
            checked={choice === "new"}
            onSelect={() => {
              choose("new");
            }}
            label="A new address"
          />
        </div>
      ) : null}
      {showFields ? (
        <div className="mt-3">
          <TextField
            id="address-line"
            label="Street or farm"
            value={fields.line}
            onChange={(line) => {
              edit({ line });
            }}
            maxLength={MAX_LINE}
            autoComplete="address-line1"
          />
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2.5">
            <TextField
              id="address-town"
              label="Town"
              value={fields.town}
              onChange={(town) => {
                edit({ town });
              }}
              maxLength={MAX_TOWN}
              autoComplete="address-level2"
            />
            <TextField
              id="address-postal"
              label="Postal code"
              optional
              value={fields.postalCode}
              onChange={(postalCode) => {
                edit({ postalCode: postalCode.replace(/\D/g, "") });
              }}
              inputMode="numeric"
              maxLength={4}
              autoComplete="postal-code"
              error={postalError}
            />
          </div>
          <SelectField
            id="address-province"
            label="Province"
            value={fields.province}
            onChange={(province) => {
              edit({ province });
            }}
            options={PROVINCES.map((p) => ({
              value: p,
              label: PROVINCE_LABELS[p],
            }))}
            placeholder="Choose the province"
          />
        </div>
      ) : null}
      <p className="mt-1 mb-0 text-sm text-muted-foreground">
        Buyers see the town only. The street address shows after they pay.
      </p>
      {error ? (
        <p
          role="alert"
          className="mt-1 mb-0 flex items-start gap-1.5 text-sm font-semibold text-destructive"
        >
          <AlertTriangle
            aria-hidden="true"
            className="mt-0.5 size-[15px] shrink-0"
          />
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

/**
 * One radio row of the picker (52px, divider below).
 *
 * @param props - Component props
 * @param props.checked - Chosen or not
 * @param props.onSelect - Chooses it
 * @param props.label - The address text
 * @param props.note - A muted note under it
 * @returns The row
 */
function RadioRow({
  checked,
  onSelect,
  label,
  note,
}: {
  checked: boolean;
  onSelect: () => void;
  label: string;
  note?: string;
}) {
  return (
    <label className="flex min-h-[52px] cursor-pointer items-center gap-3 border-b border-border py-2 text-base">
      <input
        type="radio"
        name="collection-address"
        checked={checked}
        onChange={onSelect}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className={cn(
          "flex size-[22px] shrink-0 items-center justify-center rounded-full border-[1.5px] peer-focus-visible:ring-2 peer-focus-visible:ring-ring",
          checked ? "border-primary" : "border-muted-foreground"
        )}
      >
        {checked ? <span className="size-3 rounded-full bg-primary" /> : null}
      </span>
      <span className="min-w-0">
        {label}
        {note ? (
          <small className="block text-sm text-muted-foreground">{note}</small>
        ) : null}
      </span>
    </label>
  );
}
