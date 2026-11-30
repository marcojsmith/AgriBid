import { describe, expect, it } from "vitest";

import {
  EMPTY_SELL_FORM,
  conditionSummary,
  digitsOnly,
  firstOpenStep,
  formFromDraft,
  formatPct,
  groupDigits,
  imagesFromForm,
  machineErrors,
  payoutEstimate,
  photoProgress,
  placeOf,
  priceErrors,
  streetOf,
  toNumber,
  toSaveDraftArgs,
  type SellDraft,
  type SellForm,
} from "./sellForm";

const REQUIRED = [
  "front",
  "rear",
  "left_side",
  "right_side",
  "cab_interior",
  "hour_meter",
  "engine_bay",
  "tyres",
] as const;
const SETTINGS = {
  minPhotosPerLot: 8,
  requiredPhotoAngles: [...REQUIRED],
  commissionPct: 8,
  vatRatePct: 15,
};
const NOW = Date.UTC(2026, 10, 25, 6, 30);
const ADDRESS = {
  line: "14 Kerk Street",
  town: "Malmesbury",
  postalCode: "7300",
  province: "western_cape" as const,
};

/**
 * A draft as `sell.getMyDraft` returns it, with overrides.
 *
 * @param overrides - Fields to replace
 * @returns The draft
 */
function makeDraft(overrides: Partial<SellDraft> = {}): SellDraft {
  return {
    lotId: "lot1" as SellDraft["lotId"],
    status: "draft",
    title: "",
    categoryId: null,
    make: "",
    model: "",
    year: 0,
    operatingHours: 0,
    location: "",
    province: null,
    startingPrice: 0,
    reservePrice: 0,
    conditionChecklist: null,
    powerKw: null,
    drive: null,
    transmission: null,
    frontTyrePct: null,
    rearTyrePct: null,
    serialNumber: null,
    coldStartVideo: null,
    coldStartVideoUrl: null,
    images: { additional: [] },
    imageAngles: {},
    photos: [],
    photoCount: 0,
    collectionAddress: null,
    rejectionReason: null,
    rejectedAt: null,
    updatedAt: NOW,
    ...overrides,
  };
}

/**
 * A complete form.
 *
 * @param overrides - Fields to replace
 * @returns The form
 */
function fullForm(overrides: Partial<SellForm> = {}): SellForm {
  return {
    ...EMPTY_SELL_FORM,
    photos: Object.fromEntries(REQUIRED.map((a) => [a, `s_${a}`])),
    categoryId: "cat1",
    make: "New Holland",
    model: "T6070",
    year: "2016",
    hours: "4850",
    openingBid: "400000",
    reserve: "450000",
    address: ADDRESS,
    ...overrides,
  };
}

describe("number helpers", () => {
  it("keeps digits, groups them and reads them", () => {
    expect(digitsOnly("R 400 000")).toBe("400000");
    expect(groupDigits("4850")).toBe("4 850");
    expect(groupDigits("400000")).toBe("400 000");
    expect(toNumber("")).toBeUndefined();
    expect(toNumber("0")).toBe(0);
    expect(toNumber("1 200")).toBe(1200);
  });

  it("formats a percentage", () => {
    expect(formatPct(8)).toBe("8%");
    expect(formatPct(7.5)).toBe("7.5%");
  });
});

describe("formFromDraft", () => {
  it("starts a fresh draft with nothing set and a reserve chosen", () => {
    const form = formFromDraft(makeDraft());
    expect(form).toEqual({ ...EMPTY_SELL_FORM });
  });

  it("fills every field of a saved draft", () => {
    const form = formFromDraft(
      makeDraft({
        categoryId: "cat1" as SellDraft["categoryId"],
        make: "New Holland",
        model: "T6070",
        year: 2016,
        operatingHours: 4850,
        startingPrice: 400_000,
        reservePrice: 0,
        powerKw: 104,
        drive: "4wd",
        transmission: "Semi-powershift",
        frontTyrePct: 70,
        rearTyrePct: 65,
        serialNumber: "ZBJC12345",
        coldStartVideo: "vid" as SellDraft["coldStartVideo"],
        conditionChecklist: {
          engine: true,
          hydraulics: true,
          tires: false,
          serviceHistory: false,
          notes: "Aircon needs a regas.",
        },
        collectionAddress: ADDRESS,
      })
    );
    expect(form).toMatchObject({
      categoryId: "cat1",
      year: "2016",
      hours: "4850",
      openingBid: "400000",
      hasReserve: false,
      reserve: "",
      powerKw: "104",
      drive: "4wd",
      coldStartVideo: "vid",
      address: ADDRESS,
    });
    expect(form.condition.notes).toBe("Aircon needs a regas.");
  });

  it("keeps a 0-hour reading once the machine is started", () => {
    expect(
      formFromDraft(makeDraft({ year: 2026, operatingHours: 0 })).hours
    ).toBe("0");
  });

  it("puts photos on their shot, named slots on theirs, and keeps the rest", () => {
    const form = formFromDraft(
      makeDraft({
        images: { front: "a", engine: "b", additional: ["c", "d", "e"] },
        photos: [
          { ref: "a", url: null, angle: null },
          { ref: "b", url: null, angle: null },
          { ref: "c", url: null, angle: "tyres" },
          { ref: "d", url: null, angle: null },
          { ref: "e", url: null, angle: "tyres" },
        ],
      })
    );
    expect(form.photos).toEqual({ front: "a", engine_bay: "b", tyres: "c" });
    expect(form.extraPhotos).toEqual(["d", "e"]);
  });
});

describe("imagesFromForm and toSaveDraftArgs", () => {
  it("maps shots to the named slots and the rest to additional", () => {
    const { images, imageAngles } = imagesFromForm(
      fullForm({ extraPhotos: ["old"] })
    );
    expect(images).toEqual({
      front: "s_front",
      engine: "s_engine_bay",
      cabin: "s_cab_interior",
      rear: "s_rear",
      additional: [
        "s_left_side",
        "s_right_side",
        "s_hour_meter",
        "s_tyres",
        "old",
      ],
    });
    expect(imageAngles.s_tyres).toBe("tyres");
    expect(imageAngles).not.toHaveProperty("old");
  });

  it("builds the save arguments, leaving out blank and invalid fields", () => {
    const args = toSaveDraftArgs(
      fullForm({
        powerKw: "5000",
        frontTyrePct: "70",
        transmission: "  ",
        serialNumber: " ZB1 ",
        drive: "4wd",
      }),
      "lot1"
    );
    expect(args).toMatchObject({
      lotId: "lot1",
      categoryId: "cat1",
      year: 2016,
      operatingHours: 4850,
      startingPrice: 400_000,
      reservePrice: 450_000,
      frontTyrePct: 70,
      serialNumber: "ZB1",
      drive: "4wd",
      coldStartVideo: null,
      collectionAddress: ADDRESS,
    });
    expect(args).not.toHaveProperty("powerKw");
    expect(args).not.toHaveProperty("transmission");
    expect(args).not.toHaveProperty("title");
  });

  it("sends reserve 0 for No reserve and nothing for a new, empty lot", () => {
    const args = toSaveDraftArgs(
      { ...EMPTY_SELL_FORM, hasReserve: false, reserve: "300" },
      null
    );
    expect(args.reservePrice).toBe(0);
    expect(args).not.toHaveProperty("lotId");
    expect(args).not.toHaveProperty("categoryId");
    expect(args).not.toHaveProperty("collectionAddress");
    expect(args.images).toEqual({ additional: [] });
  });
});

describe("photoProgress", () => {
  it("counts the required shots and what is missing", () => {
    const form: SellForm = {
      ...EMPTY_SELL_FORM,
      photos: { front: "a", rear: "b", left_side: "c" },
    };
    expect(photoProgress(form, SETTINGS)).toEqual({
      have: 3,
      total: 8,
      remaining: 5,
      missing: [
        "right_side",
        "cab_interior",
        "hour_meter",
        "engine_bay",
        "tyres",
      ],
    });
  });

  it("is done with all eight shots", () => {
    expect(photoProgress(fullForm(), SETTINGS).remaining).toBe(0);
  });

  it("needs a missing shot even when an optional photo is added", () => {
    const photos = { ...fullForm().photos };
    delete photos.tyres;
    const progress = photoProgress(
      { ...fullForm(), photos: { ...photos, serial_plate: "x" } },
      SETTINGS
    );
    expect(progress.have).toBe(7);
    expect(progress.remaining).toBe(1);
    expect(progress.missing).toEqual(["tyres"]);
  });

  it("counts optional photos towards a higher admin minimum", () => {
    const form = fullForm({ extraPhotos: ["x"] });
    expect(
      photoProgress(form, { ...SETTINGS, minPhotosPerLot: 10 })
    ).toMatchObject({ have: 9, total: 10, remaining: 1 });
  });
});

describe("machineErrors", () => {
  it("is empty for a complete machine", () => {
    expect(machineErrors(fullForm(), NOW)).toEqual({});
  });

  it("names every missing field", () => {
    expect(machineErrors(EMPTY_SELL_FORM, NOW)).toEqual({
      categoryId: "Choose the machine type.",
      make: "Enter the make, for example John Deere.",
      model: "Enter the model.",
      year: "Enter the year.",
      hours: "Enter the hours on the meter.",
      address: "Choose where the machine stands.",
    });
  });

  it("refuses a future year and out-of-range specs", () => {
    const errors = machineErrors(
      fullForm({ year: "2036", powerKw: "2500", rearTyrePct: "120" }),
      NOW
    );
    expect(errors.year).toBe("Can't be in the future.");
    expect(errors.powerKw).toBe("Power must be between 0 and 2000 kW.");
    expect(errors.rearTyrePct).toBe("Rear tyre must be between 0 and 100%.");
  });
});

describe("priceErrors", () => {
  it("is empty for a valid price", () => {
    expect(priceErrors(fullForm())).toEqual({});
    expect(priceErrors(fullForm({ hasReserve: false, reserve: "" }))).toEqual(
      {}
    );
  });

  it("needs an opening bid and a reserve not below it", () => {
    expect(priceErrors(fullForm({ openingBid: "", reserve: "" }))).toEqual({
      openingBid: "Enter an opening bid above zero.",
      reserve: "Enter the reserve, or choose No reserve.",
    });
    expect(priceErrors(fullForm({ reserve: "350000" })).reserve).toBe(
      "Reserve can't be lower than the opening bid."
    );
  });
});

describe("firstOpenStep", () => {
  it("opens the first step that still needs something", () => {
    expect(firstOpenStep(EMPTY_SELL_FORM, SETTINGS, NOW)).toBe(1);
    expect(firstOpenStep(fullForm({ make: "" }), SETTINGS, NOW)).toBe(2);
    expect(firstOpenStep(fullForm({ openingBid: "" }), SETTINGS, NOW)).toBe(3);
    expect(firstOpenStep(fullForm(), SETTINGS, NOW)).toBe(4);
  });
});

describe("payoutEstimate", () => {
  it("works out commission, VAT on it and the payout at the reserve", () => {
    expect(payoutEstimate(fullForm(), SETTINGS)).toEqual({
      salePrice: 450_000,
      commission: 36_000,
      vat: 5_400,
      payout: 408_600,
    });
  });

  it("is hidden for No reserve or a blank reserve", () => {
    expect(payoutEstimate(fullForm({ hasReserve: false }), SETTINGS)).toBe(
      null
    );
    expect(payoutEstimate(fullForm({ reserve: "" }), SETTINGS)).toBe(null);
  });

  it("is hidden while the reserve is below the opening bid", () => {
    expect(payoutEstimate(fullForm({ reserve: "350000" }), SETTINGS)).toBe(
      null
    );
  });
});

describe("text helpers", () => {
  it("formats places and streets", () => {
    expect(placeOf(ADDRESS)).toBe("Malmesbury, Western Cape");
    expect(streetOf(ADDRESS)).toBe("14 Kerk Street, Malmesbury 7300");
    expect(streetOf({ ...ADDRESS, postalCode: undefined })).toBe(
      "14 Kerk Street, Malmesbury"
    );
  });

  it("summarises the condition ticks", () => {
    expect(
      conditionSummary({
        engine: true,
        hydraulics: true,
        tires: true,
        serviceHistory: false,
        notes: "",
      })
    ).toBe("Engine, hydraulics, tyres. Seller says.");
    expect(conditionSummary(EMPTY_SELL_FORM.condition)).toBe("Nothing ticked");
  });
});
