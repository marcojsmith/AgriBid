/**
 * Sell wizard fixtures shared by its tests and the dev-only design-system
 * frames: the New Holland T6070 of `sell-r1` (Naidoo Landbou, farming
 * business, VAT registered).
 */

import type {
  KnownAddress,
  SellDraft,
  SellSettings,
  SellerReadiness,
} from "@/lib/sellForm";

/** Admin numbers as `sell.getSellSettings` returns them. */
export const SELL_SETTINGS: SellSettings = {
  commissionPct: 8,
  vatRatePct: 15,
  approvalBusinessDays: 2,
  minPhotosPerLot: 8,
  requiredPhotoAngles: [
    "front",
    "rear",
    "left_side",
    "right_side",
    "cab_interior",
    "hour_meter",
    "engine_bay",
    "tyres",
  ],
};

/** A seller who may send lots. */
export const READY_SELLER: SellerReadiness = {
  ready: true,
  missing: [],
  idVerified: true,
  sellerType: "farming_business",
  vatRegistered: true,
  sellingAs: "Naidoo Landbou",
};

/** A first-time seller: nothing done yet. */
export const NEW_SELLER: SellerReadiness = {
  ready: false,
  missing: ["idVerified", "sellerType", "vatRegistered"],
  idVerified: false,
  sellerType: null,
  vatRegistered: null,
  sellingAs: "Thandi N.",
};

/** The machine types. */
export const CATEGORIES = [
  { _id: "cat_tractors", _creationTime: 0, name: "Tractors", isActive: true },
  { _id: "cat_balers", _creationTime: 0, name: "Balers", isActive: true },
];

/** The T6070's collection address. */
export const KERK_STREET = {
  line: "14 Kerk Street",
  town: "Malmesbury",
  postalCode: "7300",
  province: "western_cape" as const,
};

/** Addresses used before: one lot, plus the free-text Account address. */
export const KNOWN_ADDRESSES: KnownAddress[] = [
  {
    source: "lot",
    lotId: "lot_case" as KnownAddress["lotId"],
    ...KERK_STREET,
    formatted: "14 Kerk Street, Malmesbury 7300, Western Cape",
    lastUsedAt: 1,
  },
  {
    source: "account",
    lotId: null,
    line: "Farm Rietfontein",
    town: null,
    postalCode: null,
    province: null,
    formatted: "Farm Rietfontein",
    lastUsedAt: null,
  },
];

/** The eight shots' storage refs. */
const SHOTS = SELL_SETTINGS.requiredPhotoAngles;

/**
 * A draft of the T6070 with the photos named in `photoUrls` (by shot), with
 * overrides.
 *
 * @param overrides - Fields to replace
 * @param photoUrls - Preview URL per shot ref; all eight shots by default
 * @returns The draft
 */
export function makeSellDraft(
  overrides: Partial<SellDraft> = {},
  photoUrls: (string | null)[] = SHOTS.map(() => null)
): SellDraft {
  const photos = SHOTS.slice(0, photoUrls.length).map((angle, i) => ({
    ref: `photo_${angle}`,
    url: photoUrls[i] ?? null,
    angle,
    uploaded: true,
  }));
  return {
    lotId: "lot_t6070" as SellDraft["lotId"],
    status: "draft",
    title: "New Holland T6070",
    categoryId: "cat_tractors" as SellDraft["categoryId"],
    make: "New Holland",
    model: "T6070",
    year: 2016,
    operatingHours: 4850,
    location: "Malmesbury",
    province: "western_cape",
    startingPrice: 400_000,
    reservePrice: 450_000,
    reserveChoice: null,
    conditionChecklist: {
      engine: true,
      hydraulics: true,
      tires: true,
      serviceHistory: false,
      notes: "Cab aircon needs a regas. New front tyres in 2025.",
    },
    powerKw: 104,
    drive: "4wd",
    transmission: "Semi-powershift",
    frontTyrePct: 70,
    rearTyrePct: 65,
    serialNumber: "ZBJC12345",
    coldStartVideo: null,
    coldStartVideoUrl: null,
    images: { additional: photos.map((p) => p.ref) },
    imageAngles: Object.fromEntries(photos.map((p) => [p.ref, p.angle])),
    photos,
    photoCount: photos.length,
    collectionAddress: KERK_STREET,
    rejectionReason: null,
    rejectedAt: null,
    updatedAt: Date.UTC(2026, 10, 24, 14, 20),
    ...overrides,
  };
}
