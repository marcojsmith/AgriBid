/**
 * The Sell wizard's form model and its pure rules: building the form from a
 * saved draft, the `saveDraft` arguments, what each step still needs, and the
 * payout estimate. No React here, so every rule is unit tested on its own.
 */

import type { FunctionArgs, FunctionReturnType } from "convex/server";
import type { api } from "convex/_generated/api";
import type { Id } from "convex/_generated/dataModel";

import { parseRands } from "@/lib/currency";
import { getLotSpecsError, type Drive, type PhotoAngle } from "@/lib/lotSpecs";
import { calculateSellerPayout } from "@/lib/vat";
import { PROVINCE_LABELS, type Province } from "@/lib/provinces";

/** The draft `sell.getMyDraft` returns. */
export type SellDraft = NonNullable<
  FunctionReturnType<typeof api.sell.getMyDraft>
>;
/** One "Stands at" entry from `sell.getMyCollectionAddresses`. */
export type KnownAddress = FunctionReturnType<
  typeof api.sell.getMyCollectionAddresses
>[number];
/** The admin numbers the wizard shows (`sell.getSellSettings`). */
export type SellSettings = FunctionReturnType<typeof api.sell.getSellSettings>;
/** The seller-details gate (`sell.getMySellerReadiness`). */
export type SellerReadiness = NonNullable<
  FunctionReturnType<typeof api.sell.getMySellerReadiness>
>;
/** A structured collection address. */
export type CollectionAddress = NonNullable<SellDraft["collectionAddress"]>;
/** Arguments of `auctions.mutations.create.saveDraft`. */
export type SaveDraftArgs = FunctionArgs<
  typeof api.auctions.mutations.create.saveDraft
>;

/** The four steps, in order. */
export const SELL_STEPS = [
  "Photos",
  "The machine",
  "Condition and price",
  "Review",
] as const;
/** A step number, from 1. */
export type SellStep = 1 | 2 | 3 | 4;

/** Machine condition ticks ("Seller says"). */
export interface ConditionTicks {
  engine: boolean;
  hydraulics: boolean;
  tires: boolean;
  serviceHistory: boolean;
  notes: string;
}

/**
 * Everything the wizard edits. Spec numbers are kept as the digits typed;
 * the opening bid and reserve as the text typed (read with {@link priceValue}).
 */
export interface SellForm {
  /** Storage ref per shot. */
  photos: Partial<Record<PhotoAngle, string>>;
  /** Photos from older drafts that have no shot (kept, never dropped). */
  extraPhotos: string[];
  /**
   * Refs from older drafts that are not our uploads (URL-only photos). They
   * never count; their shots say "Upload again".
   */
  legacyRefs: string[];
  coldStartVideo: string | null;
  categoryId: string;
  make: string;
  model: string;
  year: string;
  hours: string;
  drive: Drive | undefined;
  powerKw: string;
  transmission: string;
  frontTyrePct: string;
  rearTyrePct: string;
  serialNumber: string;
  condition: ConditionTicks;
  openingBid: string;
  /** "Set a reserve" (true) or "No reserve" (false). */
  hasReserve: boolean;
  reserve: string;
  address: CollectionAddress | null;
}

/** A form with nothing filled in. */
export const EMPTY_SELL_FORM: SellForm = {
  photos: {},
  extraPhotos: [],
  legacyRefs: [],
  coldStartVideo: null,
  categoryId: "",
  make: "",
  model: "",
  year: "",
  hours: "",
  drive: undefined,
  powerKw: "",
  transmission: "",
  frontTyrePct: "",
  rearTyrePct: "",
  serialNumber: "",
  condition: {
    engine: false,
    hydraulics: false,
    tires: false,
    serviceHistory: false,
    notes: "",
  },
  openingBid: "",
  hasReserve: true,
  reserve: "",
  address: null,
};

/** Older drafts kept four named photo slots; this is the shot each meant. */
const LEGACY_SLOT_ANGLE: Record<
  "front" | "engine" | "cabin" | "rear",
  PhotoAngle
> = {
  front: "front",
  engine: "engine_bay",
  cabin: "cab_interior",
  rear: "rear",
};

/**
 * Keeps only the digits of a typed number ("R 400 000" → "400000").
 *
 * @param text - What was typed
 * @returns The digits
 */
export function digitsOnly(text: string): string {
  return text.replace(/\D/g, "");
}

/**
 * Groups digits in threes with a space ("400000" → "400 000").
 *
 * @param digits - Digits only
 * @returns The grouped text
 */
export function groupDigits(digits: string): string {
  const groups: string[] = [];
  for (let end = digits.length; end > 0; end -= 3) {
    groups.unshift(digits.slice(Math.max(0, end - 3), end));
  }
  return groups.join(" ");
}

/** Longest opening bid or reserve, in digits (R 9 999 999 999). */
const MAX_PRICE_DIGITS = 10;

/**
 * Tidies a typed or pasted price for its field: drops a leading "R" (the
 * field shows one) and groups plain digits in threes. Anything else (a
 * decimal part, separators) is kept as typed, so the seller sees exactly
 * what will be read; {@link priceErrors} explains it when it can't be.
 *
 * @param raw - What was typed or pasted
 * @returns The field text
 */
export function moneyText(raw: string): string {
  const text = raw.replace(/^\s*R\s*/i, "");
  if (/^[\d\s]*$/.test(text)) {
    return groupDigits(digitsOnly(text).slice(0, MAX_PRICE_DIGITS));
  }
  return text.slice(0, 2 * MAX_PRICE_DIGITS);
}

/**
 * A price field as whole rands.
 *
 * @param text - The field text
 * @returns The amount, or undefined when blank or unreadable
 */
export function priceValue(text: string): number | undefined {
  return parseRands(text).value;
}

/**
 * The photos without one shot.
 *
 * @param photos - Storage ref per shot
 * @param angle - The shot to drop
 * @returns The other shots
 */
export function withoutPhoto(
  photos: SellForm["photos"],
  angle: PhotoAngle
): SellForm["photos"] {
  return Object.fromEntries(
    Object.entries(photos).filter(([key]) => key !== angle)
  );
}

/**
 * Account → Seller details, coming back to `callbackUrl` after saving.
 *
 * @param callbackUrl - Where to come back to
 * @returns The path
 */
export function sellerDetailsPath(callbackUrl: string): string {
  return `/account/seller?${new URLSearchParams({ callbackUrl }).toString()}`;
}

/**
 * Reads a digits field as a number.
 *
 * @param digits - The field text
 * @returns The number, or undefined when blank
 */
export function toNumber(digits: string): number | undefined {
  const clean = digitsOnly(digits);
  return clean === "" ? undefined : Number(clean);
}

/**
 * A number for a form field ("" when it is not set yet).
 *
 * @param value - The saved number
 * @param isSet - Whether the saved number means something
 * @returns The field text
 */
function fieldText(value: number | null, isSet: boolean): string {
  return value === null || !isSet ? "" : String(value);
}

/**
 * A saved price for its field ("400 000"), "" when not set.
 *
 * @param value - The saved amount
 * @returns The field text
 */
function priceText(value: number): string {
  return value > 0 ? groupDigits(String(value)) : "";
}

/**
 * Whether the seller chose "Set a reserve". Lots saved before the choice was
 * stored read an opening bid with reserve 0 as "No reserve".
 *
 * @param draft - The draft
 * @returns True for "Set a reserve"
 */
function reserveChosen(draft: SellDraft): boolean {
  if (draft.reserveChoice !== null) return draft.reserveChoice === "set";
  return draft.reservePrice > 0 || draft.startingPrice === 0;
}

/**
 * Builds the form from a saved draft. Photos go to their shot; photos of
 * older drafts without a shot take the shot of their named slot when it is
 * free, otherwise they are kept as extra photos.
 *
 * @param draft - The draft from `sell.getMyDraft`
 * @returns The form
 */
export function formFromDraft(draft: SellDraft): SellForm {
  const photos: Partial<Record<PhotoAngle, string>> = {};
  const extraPhotos: string[] = [];
  const slotOf = new Map<string, PhotoAngle>();
  for (const [slot, angle] of Object.entries(LEGACY_SLOT_ANGLE)) {
    const ref = draft.images[slot as keyof typeof LEGACY_SLOT_ANGLE];
    if (ref) slotOf.set(ref, angle);
  }
  for (const photo of draft.photos) {
    if (photo.angle && !photos[photo.angle]) {
      photos[photo.angle] = photo.ref;
    }
  }
  for (const photo of draft.photos) {
    if (Object.values(photos).includes(photo.ref)) continue;
    const legacy = slotOf.get(photo.ref);
    if (!photo.angle && legacy && !photos[legacy]) {
      photos[legacy] = photo.ref;
    } else {
      extraPhotos.push(photo.ref);
    }
  }
  const machineStarted = draft.year > 0 || draft.make !== "";
  return {
    photos,
    extraPhotos,
    legacyRefs: draft.photos.filter((p) => !p.uploaded).map((p) => p.ref),
    coldStartVideo: draft.coldStartVideo,
    categoryId: draft.categoryId ?? "",
    make: draft.make,
    model: draft.model,
    year: fieldText(draft.year, draft.year > 0),
    hours: fieldText(
      draft.operatingHours,
      draft.operatingHours > 0 || machineStarted
    ),
    drive: draft.drive ?? undefined,
    powerKw: fieldText(draft.powerKw, true),
    transmission: draft.transmission ?? "",
    frontTyrePct: fieldText(draft.frontTyrePct, true),
    rearTyrePct: fieldText(draft.rearTyrePct, true),
    serialNumber: draft.serialNumber ?? "",
    condition: {
      engine: draft.conditionChecklist?.engine ?? false,
      hydraulics: draft.conditionChecklist?.hydraulics ?? false,
      tires: draft.conditionChecklist?.tires ?? false,
      serviceHistory: draft.conditionChecklist?.serviceHistory ?? false,
      notes: draft.conditionChecklist?.notes ?? "",
    },
    openingBid: priceText(draft.startingPrice),
    hasReserve: reserveChosen(draft),
    reserve: priceText(draft.reservePrice),
    address: draft.collectionAddress,
  };
}

/**
 * Every photo ref on the form, without repeats.
 *
 * @param form - The form
 * @returns The refs
 */
export function photoRefs(form: SellForm): string[] {
  const refs = [...Object.values(form.photos), ...form.extraPhotos].filter(
    (ref): ref is string => typeof ref === "string" && ref !== ""
  );
  return [...new Set(refs)];
}

/**
 * Whether a ref is an older URL-only photo that must be uploaded again.
 *
 * @param form - The form
 * @param ref - The ref (undefined for an empty shot)
 * @returns True for a legacy photo
 */
export function isLegacyPhoto(
  form: SellForm,
  ref: string | undefined
): boolean {
  return ref !== undefined && form.legacyRefs.includes(ref);
}

/**
 * How many photos are our uploads (what the server counts on submit).
 *
 * @param form - The form
 * @returns The count
 */
export function uploadedPhotoCount(form: SellForm): number {
  return photoRefs(form).filter((ref) => !isLegacyPhoto(form, ref)).length;
}

/**
 * The lot's image object and angle captions. The four named slots take the
 * matching shots; every other photo goes to `additional`.
 *
 * @param form - The form
 * @returns `images` and `imageAngles` for `saveDraft`
 */
export function imagesFromForm(form: SellForm): {
  images: NonNullable<SaveDraftArgs["images"]>;
  imageAngles: Record<string, PhotoAngle>;
} {
  const named = new Set<string>();
  const slot = (angle: PhotoAngle): string | undefined => {
    const ref = form.photos[angle];
    if (ref) named.add(ref);
    return ref;
  };
  const front = slot("front");
  const engine = slot("engine_bay");
  const cabin = slot("cab_interior");
  const rear = slot("rear");
  const additional = photoRefs(form).filter((ref) => !named.has(ref));
  const imageAngles: Record<string, PhotoAngle> = {};
  for (const [angle, ref] of Object.entries(form.photos)) {
    if (ref) imageAngles[ref] = angle as PhotoAngle;
  }
  return {
    images: {
      ...(front && { front }),
      ...(engine && { engine }),
      ...(cabin && { cabin }),
      ...(rear && { rear }),
      additional,
    },
    imageAngles,
  };
}

/**
 * Whether the seller added, removed, retook or moved a photo since the last
 * save. Compares the photos and the shot each one is in.
 *
 * @param form - The form now
 * @param saved - The form as last saved
 * @returns True when the photos differ
 */
function photosChanged(form: SellForm, saved: SellForm): boolean {
  const shots = (f: SellForm) =>
    JSON.stringify([
      Object.entries(imagesFromForm(f).imageAngles).sort(),
      photoRefs(f).sort(),
    ]);
  return shots(form) !== shots(saved);
}

/**
 * A spec for a save. A blank field is sent as `null` (clear it) only when the
 * seller blanked it: it had a value at the last save. Otherwise it is left
 * out, so a value saved elsewhere since (an admin, another tab) is kept.
 *
 * @param text - The field text now
 * @param saved - The field text at the last save
 * @param read - Turns the text into the value; undefined leaves it out
 * @returns The value, `null` to clear, or undefined to leave as it is
 */
function specChange<T>(
  text: string,
  saved: string,
  read: (text: string) => T | undefined
): T | null | undefined {
  if (text !== "") return read(text);
  return saved.trim() === "" ? undefined : null;
}

/**
 * A spec number when it is valid, so one bad field never blocks a save. Read
 * with `Number`, so a decimal an admin saved is not turned into another figure.
 *
 * @param max - Inclusive maximum
 * @returns The reader
 */
const numberUpTo =
  (max: number) =>
  (text: string): number | undefined => {
    const value = Number(text);
    return value >= 0 && value <= max ? value : undefined;
  };

/**
 * The `saveDraft` arguments for the form. An optional spec the seller blanked
 * since the last save is sent as `null` (it clears the saved value). A blank
 * one that was already blank, or an invalid one, is left out (the lot keeps
 * what it has). Angles are sent only when the seller's photos changed or the
 * server has none for a captioned photo, so an angle an admin fixed is not
 * undone by an open form. A price that can't be
 * read is left out too, so a misread amount is never saved. The reserve choice
 * is sent with the amount ("Set a reserve" with no amount is reserve 0 plus
 * "set"). A null address is
 * sent as null: it clears an address the seller started
 * replacing, so the old one is never sent for approval. Photos are refs,
 * never URLs.
 *
 * @param form - The form
 * @param lotId - The lot, once it exists
 * @param saved - The form as last saved (or as loaded from the draft)
 * @param savedAngles - The angle map the server stores
 * @returns The arguments
 */
export function toSaveDraftArgs(
  form: SellForm,
  lotId: string | null,
  saved: SellForm = EMPTY_SELL_FORM,
  savedAngles: Readonly<Record<string, string>> = imagesFromForm(saved)
    .imageAngles
): SaveDraftArgs {
  const { images, imageAngles } = imagesFromForm(form);
  // Older drafts have photos in a named slot with no stored angle; submit
  // needs one.
  const uncaptioned = Object.keys(imageAngles).some(
    (ref) => !(ref in savedAngles)
  );
  const text = (value: string) => value;
  const drive = specChange(
    form.drive ?? "",
    saved.drive ?? "",
    () => form.drive
  );
  const powerKw = specChange(form.powerKw, saved.powerKw, numberUpTo(2000));
  const frontTyrePct = specChange(
    form.frontTyrePct,
    saved.frontTyrePct,
    numberUpTo(100)
  );
  const rearTyrePct = specChange(
    form.rearTyrePct,
    saved.rearTyrePct,
    numberUpTo(100)
  );
  const transmission = specChange(
    form.transmission.trim(),
    saved.transmission,
    text
  );
  const serialNumber = specChange(
    form.serialNumber.trim(),
    saved.serialNumber,
    text
  );
  const opening = parseRands(form.openingBid);
  const reserve = form.hasReserve ? parseRands(form.reserve) : { value: 0 };
  return {
    ...(lotId !== null && { lotId }),
    ...(form.categoryId !== "" && {
      categoryId: form.categoryId as Id<"equipmentCategories">,
    }),
    make: form.make.trim(),
    model: form.model.trim(),
    year: toNumber(form.year) ?? 0,
    operatingHours: toNumber(form.hours) ?? 0,
    ...(opening.error === undefined && { startingPrice: opening.value ?? 0 }),
    ...(reserve.error === undefined && { reservePrice: reserve.value ?? 0 }),
    reserveChoice: form.hasReserve ? "set" : "none",
    conditionChecklist: {
      engine: form.condition.engine,
      hydraulics: form.condition.hydraulics,
      tires: form.condition.tires,
      serviceHistory: form.condition.serviceHistory,
      notes: form.condition.notes.trim(),
    },
    images,
    ...((uncaptioned || photosChanged(form, saved)) && { imageAngles }),
    coldStartVideo: form.coldStartVideo as Id<"_storage"> | null,
    ...(drive !== undefined && { drive }),
    ...(powerKw !== undefined && { powerKw }),
    ...(transmission !== undefined && { transmission }),
    ...(frontTyrePct !== undefined && { frontTyrePct }),
    ...(rearTyrePct !== undefined && { rearTyrePct }),
    ...(serialNumber !== undefined && { serialNumber }),
    collectionAddress: form.address,
  };
}

/** Where the seller stands on the photo step. */
export interface PhotoProgress {
  /** Photos that count towards the total. */
  have: number;
  /** Photos needed (the admin minimum, at least the required shots). */
  total: number;
  /** Photos still to add. */
  remaining: number;
  /** Required shots with no photo yet, in order. */
  missing: PhotoAngle[];
}

/**
 * Counts the photos against the minimum and the required shots.
 *
 * @param form - The form
 * @param settings - The minimum and the required shots
 * @param settings.minPhotosPerLot - Admin minimum
 * @param settings.requiredPhotoAngles - The shots that must be there
 * @returns The progress
 */
export function photoProgress(
  form: SellForm,
  settings: Pick<SellSettings, "minPhotosPerLot" | "requiredPhotoAngles">
): PhotoProgress {
  // As the server checks on submit: only uploads count, every required shot
  // needs one, and the total must reach the admin minimum (at most the
  // number of required shots, so it is always the eight).
  const required = settings.requiredPhotoAngles;
  const uploaded = (ref: string | undefined) =>
    ref !== undefined && ref !== "" && !isLegacyPhoto(form, ref);
  const missing = required.filter((angle) => !uploaded(form.photos[angle]));
  const total = Math.max(settings.minPhotosPerLot, required.length);
  const requiredHave = required.length - missing.length;
  const count = uploadedPhotoCount(form);
  const others = count - requiredHave;
  const have = requiredHave + Math.min(others, total - required.length);
  return {
    have,
    total,
    remaining: Math.max(total - count, missing.length),
    missing,
  };
}

/** A field the machine step checks. */
export type MachineField =
  | "categoryId"
  | "make"
  | "model"
  | "year"
  | "hours"
  | "address"
  | "powerKw"
  | "frontTyrePct"
  | "rearTyrePct"
  | "transmission"
  | "serialNumber";

/** A field the price step checks. */
export type PriceField = "openingBid" | "reserve";

/**
 * The machine step's errors, with the server's rules and words.
 *
 * @param form - The form
 * @param now - The clock (ms), for "in the future"
 * @returns Error per field (empty when the step is done)
 */
export function machineErrors(
  form: SellForm,
  now: number
): Partial<Record<MachineField, string>> {
  const errors: Partial<Record<MachineField, string>> = {};
  if (form.categoryId === "") errors.categoryId = "Choose the machine type.";
  if (form.make.trim() === "") {
    errors.make = "Enter the make, for example John Deere.";
  }
  if (form.model.trim() === "") errors.model = "Enter the model.";
  const year = toNumber(form.year);
  if (year === undefined || year < 1900) {
    errors.year = "Enter the year.";
  } else if (year > new Date(now).getUTCFullYear()) {
    errors.year = "Can't be in the future.";
  }
  if (toNumber(form.hours) === undefined) {
    errors.hours = "Enter the hours on the meter.";
  }
  if (form.address === null)
    errors.address = "Choose where the machine stands.";
  const specs = {
    powerKw: toNumber(form.powerKw),
    frontTyrePct: toNumber(form.frontTyrePct),
    rearTyrePct: toNumber(form.rearTyrePct),
    transmission: form.transmission,
    serialNumber: form.serialNumber,
  };
  for (const field of [
    "powerKw",
    "frontTyrePct",
    "rearTyrePct",
    "transmission",
    "serialNumber",
  ] as const) {
    const error = getLotSpecsError({ [field]: specs[field] });
    if (error) errors[field] = `${error}.`;
  }
  return errors;
}

/**
 * The price step's errors, with the server's rules and words.
 *
 * @param form - The form
 * @returns Error per field (empty when the step is done)
 */
export function priceErrors(
  form: SellForm
): Partial<Record<PriceField, string>> {
  const errors: Partial<Record<PriceField, string>> = {};
  const openingBid = parseRands(form.openingBid);
  const opening = openingBid.value ?? 0;
  if (openingBid.error) {
    errors.openingBid = openingBid.error;
  } else if (opening <= 0) {
    errors.openingBid = "Enter an opening bid above zero.";
  }
  if (form.hasReserve) {
    const parsed = parseRands(form.reserve);
    const reserve = parsed.value ?? 0;
    if (parsed.error) {
      errors.reserve = parsed.error;
    } else if (reserve <= 0) {
      errors.reserve = "Enter the reserve, or choose No reserve.";
    } else if (opening > 0 && reserve < opening) {
      errors.reserve = "Reserve can't be lower than the opening bid.";
    }
  }
  return errors;
}

/**
 * The first step that still needs something (4 when all are done).
 *
 * @param form - The form
 * @param settings - The photo rules
 * @param now - The clock (ms)
 * @returns The step to open
 */
export function firstOpenStep(
  form: SellForm,
  settings: Pick<SellSettings, "minPhotosPerLot" | "requiredPhotoAngles">,
  now: number
): SellStep {
  if (photoProgress(form, settings).remaining > 0) return 1;
  if (Object.keys(machineErrors(form, now)).length > 0) return 2;
  if (Object.keys(priceErrors(form)).length > 0) return 3;
  return 4;
}

/**
 * The payout estimate shown under the reserve: "If it sells at R X:
 * commission R Y + VAT R Z. You receive R W." Only for a valid reserve (no
 * estimate for "No reserve").
 *
 * @param form - The form
 * @param settings - Commission and VAT percentages
 * @returns The breakdown, or null when there is nothing to estimate
 */
export function payoutEstimate(
  form: SellForm,
  settings: Pick<SellSettings, "commissionPct" | "vatRatePct">
) {
  if (!form.hasReserve || priceErrors(form).reserve) return null;
  const reserve = priceValue(form.reserve) ?? 0;
  return calculateSellerPayout({
    salePrice: reserve,
    commissionPct: settings.commissionPct,
    vatRatePct: settings.vatRatePct,
  });
}

/**
 * Formats a percentage without trailing zeros ("8%", "7.5%").
 *
 * @param pct - The percentage
 * @returns The text
 */
export function formatPct(pct: number): string {
  return `${String(Math.round(pct * 100) / 100)}%`;
}

/**
 * "Malmesbury, Western Cape".
 *
 * @param address - The address
 * @param address.town - Town
 * @param address.province - Province
 * @returns The public place
 */
export function placeOf(address: { town: string; province: Province }): string {
  return `${address.town}, ${PROVINCE_LABELS[address.province]}`;
}

/**
 * "14 Kerk Street, Malmesbury 7300".
 *
 * @param address - The address
 * @returns The street line with town and postal code
 */
export function streetOf(address: CollectionAddress): string {
  const town = address.postalCode
    ? `${address.town} ${address.postalCode}`
    : address.town;
  return `${address.line}, ${town}`;
}

/**
 * The Condition review line, in plain words: "Engine runs well · Hydraulics
 * work · Note: Cab aircon needs a regas." ("Nothing ticked" when no box is
 * ticked).
 *
 * @param condition - The ticks and note
 * @returns The summary
 */
export function conditionSummary(condition: ConditionTicks): string {
  const ticked = [
    condition.engine && "Engine runs well",
    condition.hydraulics && "Hydraulics work",
    condition.tires && "Tyres over half left",
    condition.serviceHistory && "Service records",
  ].filter((part): part is string => typeof part === "string");
  const note = condition.notes.trim();
  return [
    ...(ticked.length > 0 ? ticked : ["Nothing ticked"]),
    ...(note === "" ? [] : [`Note: ${note}`]),
  ].join(" · ");
}
