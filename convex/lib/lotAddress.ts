/**
 * Per-lot collection address (owner decision 6, ADR 0017).
 *
 * The seller says where the machine stands for each lot. The whole address is
 * stored encrypted on `lots.collectionAddress` (same AES-GCM PII key as
 * `profiles.collectionAddress`); only its town and province are copied to the
 * public `lots.location` and `lots.province`. The street line is shown to a
 * buyer only after an admin confirms their payment.
 */

import { ConvexError, v, type Infer } from "convex/values";

import { decryptPII, encryptPII } from "./encryption";
import { isProvince, PROVINCE_LABELS, provinceValidator } from "./provinces";

/** Longest street line accepted (characters, after trimming). */
export const MAX_ADDRESS_LINE_LENGTH = 200;
/** Longest town accepted (characters, after trimming). */
export const MAX_ADDRESS_TOWN_LENGTH = 80;
/** South African postal codes are four digits. */
const POSTAL_CODE_PATTERN = /^\d{4}$/;

/** Validator for a structured collection address sent by the wizard. */
export const collectionAddressValidator = v.object({
  /** Street, farm name or directions, e.g. "14 Kerk Street". */
  line: v.string(),
  /** Town shown to buyers on the lot, e.g. "Malmesbury". */
  town: v.string(),
  /** Optional four-digit postal code. */
  postalCode: v.optional(v.string()),
  province: provinceValidator,
});

/** A structured collection address. */
export type CollectionAddress = Infer<typeof collectionAddressValidator>;

/**
 * Trims a value and collapses runs of whitespace to one space.
 *
 * @param value - Raw input
 * @returns The cleaned value
 */
function clean(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

/**
 * Cleans and validates a collection address from the wizard.
 *
 * @param address - The raw address
 * @returns The cleaned address (no empty postal code)
 * @throws ConvexError when a part is empty, too long or malformed
 */
export function normalizeCollectionAddress(
  address: CollectionAddress
): CollectionAddress {
  const line = clean(address.line);
  const town = clean(address.town);
  const postalCode =
    address.postalCode === undefined ? "" : clean(address.postalCode);
  if (line.length === 0) {
    throw new ConvexError("Enter the street address or farm name.");
  }
  if (line.length > MAX_ADDRESS_LINE_LENGTH) {
    throw new ConvexError(
      `The street address can be at most ${String(MAX_ADDRESS_LINE_LENGTH)} characters.`
    );
  }
  if (town.length === 0) {
    throw new ConvexError("Enter the town.");
  }
  if (town.length > MAX_ADDRESS_TOWN_LENGTH) {
    throw new ConvexError(
      `The town can be at most ${String(MAX_ADDRESS_TOWN_LENGTH)} characters.`
    );
  }
  if (postalCode !== "" && !POSTAL_CODE_PATTERN.test(postalCode)) {
    throw new ConvexError("The postal code must be 4 digits.");
  }
  return {
    line,
    town,
    ...(postalCode !== "" && { postalCode }),
    province: address.province,
  };
}

/**
 * Encrypts a (normalized) address for `lots.collectionAddress`.
 *
 * @param address - The address
 * @returns The ciphertext
 */
export async function encryptCollectionAddress(
  address: CollectionAddress
): Promise<string> {
  const encrypted = await encryptPII(JSON.stringify(address));
  if (encrypted === undefined) {
    throw new Error("encryptCollectionAddress: nothing to encrypt");
  }
  return encrypted;
}

/**
 * Narrows parsed JSON to a collection address.
 *
 * @param value - Parsed JSON
 * @returns True when it has the address shape
 */
function isCollectionAddress(value: unknown): value is CollectionAddress {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.line === "string" &&
    typeof record.town === "string" &&
    (record.postalCode === undefined ||
      typeof record.postalCode === "string") &&
    isProvince(record.province)
  );
}

/**
 * Decrypts `lots.collectionAddress`. Returns null when the lot has none or the
 * stored value cannot be read as an address (never throws on bad data, so one
 * corrupt row cannot break a seller's address list).
 *
 * @param encrypted - The stored ciphertext
 * @returns The address, or null
 */
export async function decryptCollectionAddress(
  encrypted: string | undefined
): Promise<CollectionAddress | null> {
  if (encrypted === undefined) return null;
  try {
    const plain = await decryptPII(encrypted);
    if (plain === undefined) return null;
    const parsed: unknown = JSON.parse(plain);
    return isCollectionAddress(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * One-line form shown to a buyer after payment, e.g.
 * "14 Kerk Street, Malmesbury 7300, Western Cape".
 *
 * @param address - The address
 * @returns The formatted address
 */
export function formatCollectionAddress(address: CollectionAddress): string {
  const town =
    address.postalCode === undefined
      ? address.town
      : `${address.town} ${address.postalCode}`;
  return `${address.line}, ${town}, ${PROVINCE_LABELS[address.province]}`;
}

/**
 * Comparison key for de-duplicating addresses (case and spacing ignored).
 *
 * @param text - Any address text
 * @returns The key
 */
export function addressKey(text: string): string {
  return clean(text).toLowerCase().replace(/[.,]/g, "");
}

/**
 * Builds an address for a legacy lot from the seller's free-text Account
 * address plus the lot's own town and province. Used when a lot is submitted
 * without its own address (the pre-S2 wizard), so every submitted lot carries
 * a snapshot of where it stands.
 *
 * @param accountAddress - The decrypted Account collection address
 * @param town - The lot's `location`
 * @param province - The lot's `province`
 * @returns The address, or null when any part is missing
 */
export function addressFromAccount(
  accountAddress: string | undefined,
  town: string,
  province: string | undefined
): CollectionAddress | null {
  const line = accountAddress === undefined ? "" : clean(accountAddress);
  const cleanTown = clean(town);
  if (line === "" || cleanTown === "" || !isProvince(province)) return null;
  return {
    line: line.slice(0, MAX_ADDRESS_LINE_LENGTH),
    town: cleanTown.slice(0, MAX_ADDRESS_TOWN_LENGTH),
    province,
  };
}

/** Where a lot's collection address came from. */
export type CollectionAddressSource = "lot" | "account";

/** A lot's collection address as shown to the buyer (after payment) or an admin. */
export interface ResolvedCollectionAddress {
  /** Structured address; null for the free-text Account address. */
  address: CollectionAddress | null;
  formatted: string;
  source: CollectionAddressSource;
}

/**
 * A lot's collection address: its own, else (older lots with no
 * `collectionAddress` field) the seller's Account address. A lot whose own
 * address cannot be read returns null and logs an error: the Account address
 * is never sent in its place, because it may not be where this machine is.
 *
 * @param lot - The lot (id and encrypted address)
 * @param lot._id - The lot id, for the error log
 * @param lot.collectionAddress - The lot's encrypted address, if any
 * @param encryptedAccountAddress - The seller's encrypted Account address
 * @returns The address, or null when there is none to show
 */
export async function resolveCollectionAddress(
  lot: { _id: string; collectionAddress?: string },
  encryptedAccountAddress: string | undefined
): Promise<ResolvedCollectionAddress | null> {
  if (lot.collectionAddress !== undefined) {
    const address = await decryptCollectionAddress(lot.collectionAddress);
    if (address === null) {
      console.error("Could not read the collection address of lot", lot._id);
      return null;
    }
    return {
      address,
      formatted: formatCollectionAddress(address),
      source: "lot",
    };
  }
  let account: string | undefined;
  try {
    account = (await decryptPII(encryptedAccountAddress))?.trim();
  } catch {
    console.error(
      "Could not read the Account collection address for lot",
      lot._id
    );
    return null;
  }
  if (!account) return null;
  return { address: null, formatted: account, source: "account" };
}
