/**
 * The two parties of a tax invoice: the business (from the settings) and the
 * recipient (from their profile, ADR 0068).
 */

import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { decryptPII } from "./encryption";
import type {
  InvoiceHoldReason,
  InvoiceRecipient,
  InvoiceSupplier,
} from "./invoiceValidators";

/** What the business still has to enter before anything is issued. */
export type SupplierField =
  "vatNumber" | "legalName" | "streetAddress" | "town" | "postalCode";

/**
 * A VAT number with spaces removed, or null unless it is 10 digits starting 4.
 *
 * @param value - As typed
 * @returns The digits, or null
 */
export function normaliseVatNumber(value: string | undefined): string | null {
  const digits = (value ?? "").replace(/\s+/g, "");
  return /^4\d{9}$/.test(digits) ? digits : null;
}

/**
 * One text setting, trimmed, or undefined when unset or blank.
 *
 * @param ctx - Query or mutation context
 * @param key - Setting key
 * @returns The text
 */
async function textSetting(
  ctx: QueryCtx,
  key: string
): Promise<string | undefined> {
  const row = await ctx.db
    .query("settings")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
  const value = typeof row?.value === "string" ? row.value.trim() : "";
  return value === "" ? undefined : value;
}

/**
 * The business as it would be printed now. Invoicing is off while anything
 * required is missing.
 *
 * @param ctx - Query or mutation context
 * @returns The supplier (null when off) and the missing fields
 */
export async function readSupplier(
  ctx: QueryCtx
): Promise<{ supplier: InvoiceSupplier | null; missing: SupplierField[] }> {
  const [
    vatNo,
    legalName,
    streetAddress,
    town,
    postalCode,
    registrationNo,
    email,
    telephone,
  ] = await Promise.all(
    [
      "vatNo",
      "legalName",
      "streetAddress",
      "addressLocality",
      "postalCode",
      "registrationNo",
      "email",
      "telephone",
    ].map((key) => textSetting(ctx, `business.${key}`))
  );
  const vatNumber = normaliseVatNumber(vatNo);
  const missing: SupplierField[] = [];
  if (vatNumber === null) missing.push("vatNumber");
  if (!legalName) missing.push("legalName");
  if (!streetAddress) missing.push("streetAddress");
  if (!town) missing.push("town");
  if (!postalCode) missing.push("postalCode");
  if (
    vatNumber === null ||
    !legalName ||
    !streetAddress ||
    !town ||
    !postalCode
  ) {
    return { supplier: null, missing };
  }
  return {
    supplier: {
      legalName,
      streetAddress,
      town,
      postalCode,
      vatNumber,
      ...(registrationNo && { registrationNo }),
      ...(email && { email }),
      ...(telephone && { telephone }),
    },
    missing,
  };
}

/** A recipient's printable fields; "" where nothing is held. */
export interface RecipientDetails {
  name: string;
  streetAddress: string;
  town: string;
  postalCode: string;
  vatNumber: string;
}

/** Details as far as they can be read. */
export interface ResolvedDetails {
  /** An unreadable field is "". */
  details: RecipientDetails;
  unreadable: (keyof RecipientDetails)[];
}

/** Each field's text, or null when it cannot be decrypted. */
type ReadDetails = Record<keyof RecipientDetails, string | null>;

/**
 * Decrypts a stored field and trims it.
 *
 * @param value - Stored value
 * @returns The text ("" when unset), or null when it cannot be decrypted
 */
async function plain(value: string | undefined): Promise<string | null> {
  try {
    return (await decryptPII(value))?.trim() ?? "";
  } catch {
    return null;
  }
}

/**
 * How to read each field from the profile itself: company name else full name,
 * and the registration address. Lazy, so an overridden field is never read.
 *
 * @param profile - The profile
 * @returns One reader per field
 */
function profileReaders(
  profile: Doc<"profiles">
): Record<keyof RecipientDetails, () => Promise<string | null>> {
  const company = profile.companyName?.trim() ?? "";
  return {
    name: async () =>
      company === "" ? await plain(profile.fullName) : company,
    streetAddress: () => plain(profile.streetAddress),
    town: () => plain(profile.town),
    postalCode: () => plain(profile.postalCode),
    vatNumber: () => Promise.resolve(""),
  };
}

/**
 * What the profile itself holds, before the user's invoice overrides.
 *
 * @param profile - The profile
 * @returns Each field, null where it cannot be decrypted
 */
export async function profileDetails(
  profile: Doc<"profiles">
): Promise<ReadDetails> {
  const read = profileReaders(profile);
  const [name, streetAddress, town, postalCode, vatNumber] = await Promise.all([
    read.name(),
    read.streetAddress(),
    read.town(),
    read.postalCode(),
    read.vatNumber(),
  ]);
  return { name, streetAddress, town, postalCode, vatNumber };
}

/**
 * What would be printed for a user: each invoice field they saved, else the
 * profile's value. A profile field is only decrypted when it is needed, so a
 * saved value replaces an unreadable one.
 *
 * @param profile - The profile
 * @returns The details and which of them cannot be read
 */
export async function invoiceDetails(
  profile: Doc<"profiles">
): Promise<ResolvedDetails> {
  const read = profileReaders(profile);
  const unreadable: (keyof RecipientDetails)[] = [];
  const resolve = async (
    field: keyof RecipientDetails,
    saved: string | undefined
  ): Promise<string> => {
    const own = await plain(saved);
    // An unreadable saved value is not replaced by the profile's: that could
    // print a different address from the one the user chose.
    const value = own === "" ? await read[field]() : own;
    if (value === null) unreadable.push(field);
    return value ?? "";
  };
  const [name, streetAddress, town, postalCode, vatNumber] = await Promise.all([
    resolve("name", profile.invoiceName),
    resolve("streetAddress", profile.invoiceStreetAddress),
    resolve("town", profile.invoiceTown),
    resolve("postalCode", profile.invoicePostalCode),
    resolve("vatNumber", profile.invoiceVatNumber),
  ]);
  return {
    details: { name, streetAddress, town, postalCode, vatNumber },
    unreadable,
  };
}

/**
 * The recipient of a new document, or why one cannot be issued to them yet.
 *
 * @param ctx - Query or mutation context
 * @param userId - The buyer or seller
 * @returns The recipient, or the hold reason
 */
export async function readRecipient(
  ctx: QueryCtx,
  userId: string
): Promise<{ recipient: InvoiceRecipient } | { reason: InvoiceHoldReason }> {
  const profile = await ctx.db
    .query("profiles")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .unique();
  // A user with no profile (an imported seller) has no address either.
  if (!profile) return { reason: "recipient_address_missing" };
  const { details, unreadable } = await invoiceDetails(profile);
  if (unreadable.length > 0) return { reason: "details_unreadable" };
  const { name, streetAddress, town, postalCode, vatNumber } = details;
  if (!name) return { reason: "recipient_name_missing" };
  if (!streetAddress || !town || !postalCode) {
    return { reason: "recipient_address_missing" };
  }
  if (profile.vatRegistered === true && !vatNumber) {
    return { reason: "recipient_vat_number_missing" };
  }
  return {
    recipient: {
      name,
      streetAddress,
      town,
      postalCode,
      ...(vatNumber && { vatNumber }),
    },
  };
}
