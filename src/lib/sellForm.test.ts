import { describe, expect, it } from "vitest";

import { SELLER_PAYOUT_CASES } from "@/test/sellerPayoutCases";

import {
  EMPTY_SELL_FORM,
  conditionSummary,
  digitsOnly,
  firstOpenStep,
  formFromDraft,
  formatPct,
  groupDigits,
  imagesFromForm,
  isLegacyPhoto,
  machineErrors,
  moneyText,
  payoutEstimate,
  photoProgress,
  placeOf,
  priceErrors,
  priceValue,
  streetOf,
  toNumber,
  toSaveDraftArgs,
  uploadedPhotoCount,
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
    reserveChoice: null,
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
      openingBid: "400 000",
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
          { ref: "a", url: null, angle: null, uploaded: true },
          { ref: "b", url: null, angle: null, uploaded: true },
          { ref: "c", url: null, angle: "tyres", uploaded: true },
          { ref: "d", url: null, angle: null, uploaded: true },
          { ref: "e", url: null, angle: "tyres", uploaded: true },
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
    // Out of range and never-filled fields are left out (the lot keeps them).
    expect(args).not.toHaveProperty("powerKw");
    expect(args).not.toHaveProperty("transmission");
    expect(args).not.toHaveProperty("title");
  });

  it("sends null for each optional spec the seller blanked", () => {
    const args = toSaveDraftArgs(
      fullForm({
        drive: undefined,
        powerKw: "",
        transmission: "",
        frontTyrePct: "",
        rearTyrePct: "",
        serialNumber: " ",
      }),
      "lot1",
      fullForm({
        drive: "4wd",
        powerKw: "90",
        transmission: "CVT",
        frontTyrePct: "60",
        rearTyrePct: "40",
        serialNumber: "SN1",
      })
    );
    expect(args).toMatchObject({
      drive: null,
      powerKw: null,
      transmission: null,
      frontTyrePct: null,
      rearTyrePct: null,
      serialNumber: null,
    });
  });

  it("leaves out specs that were already blank, so nothing is wiped", () => {
    const blank = fullForm({ drive: undefined, powerKw: "", serialNumber: "" });
    const args = toSaveDraftArgs(blank, "lot1", blank);
    for (const key of ["drive", "powerKw", "serialNumber"]) {
      expect(args).not.toHaveProperty(key);
    }
  });

  it("keeps a decimal power figure an admin saved", () => {
    expect(
      toSaveDraftArgs(fullForm({ powerKw: "129.5" }), "lot1").powerKw
    ).toBe(129.5);
  });

  it("sends reserve 0 for No reserve and nothing for a new, empty lot", () => {
    const args = toSaveDraftArgs(
      { ...EMPTY_SELL_FORM, hasReserve: false, reserve: "300" },
      null
    );
    expect(args.reservePrice).toBe(0);
    expect(args.reserveChoice).toBe("none");
    expect(args).not.toHaveProperty("lotId");
    expect(args).not.toHaveProperty("categoryId");
    // null: no address yet (it also clears one the seller started replacing).
    expect(args.collectionAddress).toBeNull();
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

  it.each(SELLER_PAYOUT_CASES)(
    "gives the same cents as the payout record: $label",
    (c) => {
      expect(
        payoutEstimate(
          fullForm({ openingBid: "1000", reserve: String(c.salePrice) }),
          { ...SETTINGS, commissionPct: c.commissionPct, vatRatePct: 15 }
        )
      ).toEqual({
        salePrice: c.salePrice,
        commission: c.commission,
        vat: c.vat,
        payout: c.payout,
      });
    }
  );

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
    ).toBe("Engine runs well · Hydraulics work · Tyres over half left");
    expect(conditionSummary(EMPTY_SELL_FORM.condition)).toBe("Nothing ticked");
  });
});

describe("PR #453 round 2", () => {
  it("P1-1. reads pasted prices as rands and never saves a misread amount", () => {
    expect(moneyText("R 400 000.00")).toBe("400 000.00");
    expect(moneyText("R400000")).toBe("400 000");
    expect(moneyText("4000000000000")).toBe("4 000 000 000");

    const pasted = toSaveDraftArgs(
      fullForm({ openingBid: "R 400 000.00", reserve: "450,000" }),
      "lot1"
    );
    expect(pasted).toMatchObject({
      startingPrice: 400_000,
      reservePrice: 450_000,
    });

    const cents = fullForm({ openingBid: "400 000.50", reserve: "4x" });
    // Unreadable amounts are left out, so the lot keeps what it has.
    const args = toSaveDraftArgs(cents, "lot1");
    expect(args).not.toHaveProperty("startingPrice");
    expect(args).not.toHaveProperty("reservePrice");
    expect(priceErrors(cents)).toEqual({
      openingBid: "Enter whole rands, without cents.",
      reserve: "Enter the amount in rands, for example 400 000.",
    });
    expect(priceValue("R 400 000.00")).toBe(400_000);
    expect(priceValue("4x")).toBeUndefined();
  });

  it("P1-2. keeps 'Set a reserve' apart from the amount, both ways", () => {
    expect(
      toSaveDraftArgs(fullForm({ hasReserve: true, reserve: "" }), "lot1")
    ).toMatchObject({ reserveChoice: "set", reservePrice: 0 });
    expect(
      toSaveDraftArgs(fullForm({ hasReserve: false }), "lot1")
    ).toMatchObject({ reserveChoice: "none", reservePrice: 0 });

    const unfinished = makeDraft({
      startingPrice: 400_000,
      reservePrice: 0,
      reserveChoice: "set",
    });
    expect(formFromDraft(unfinished)).toMatchObject({
      hasReserve: true,
      reserve: "",
    });
    expect(priceErrors(formFromDraft(unfinished)).reserve).toBe(
      "Enter the reserve, or choose No reserve."
    );
    expect(
      formFromDraft(
        makeDraft({ startingPrice: 400_000, reserveChoice: "none" })
      ).hasReserve
    ).toBe(false);
    // Saved before the choice existed: an opening bid with reserve 0.
    expect(
      formFromDraft(makeDraft({ startingPrice: 400_000 })).hasReserve
    ).toBe(false);
  });

  it("P2-6. sends null to clear the address once the seller starts replacing it", () => {
    expect(
      toSaveDraftArgs(fullForm({ address: null }), "lot1").collectionAddress
    ).toBeNull();
  });

  it("P2-7. counts only uploaded photos, as the server does", () => {
    const form = formFromDraft(
      makeDraft({
        images: { front: "https://old/front.jpg", additional: ["s_rear"] },
        imageAngles: { "https://old/front.jpg": "front", s_rear: "rear" },
        photos: [
          {
            ref: "https://old/front.jpg",
            url: "https://old/front.jpg",
            angle: "front",
            uploaded: false,
          },
          { ref: "s_rear", url: null, angle: "rear", uploaded: true },
        ],
      })
    );
    expect(form.photos.front).toBe("https://old/front.jpg");
    expect(form.legacyRefs).toEqual(["https://old/front.jpg"]);
    expect(isLegacyPhoto(form, form.photos.front)).toBe(true);
    const progress = photoProgress(form, SETTINGS);
    expect(progress.have).toBe(1);
    expect(progress.missing).toContain("front");

    const legacyExtra = fullForm({
      extraPhotos: ["https://old/x.jpg"],
      legacyRefs: ["https://old/x.jpg", "s_tyres"],
    });
    expect(photoProgress(legacyExtra, SETTINGS)).toMatchObject({
      have: 7,
      remaining: 1,
      missing: ["tyres"],
    });
    expect(uploadedPhotoCount(legacyExtra)).toBe(7);
  });

  it("P3. summarises the condition in plain words with the note", () => {
    const ticks = {
      engine: true,
      hydraulics: true,
      tires: false,
      serviceHistory: true,
      notes: "  Cab aircon needs a regas.  ",
    };
    expect(conditionSummary(ticks)).toBe(
      "Engine runs well · Hydraulics work · Service records · Note: Cab aircon needs a regas."
    );
    expect(
      conditionSummary({ ...EMPTY_SELL_FORM.condition, notes: "Runs rough" })
    ).toBe("Nothing ticked · Note: Runs rough");
  });
});
