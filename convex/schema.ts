// app/convex/schema.ts
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

import {
  faqTopicValidator,
  ticketTopicValidator,
  ticketPhotoTypeValidator,
} from "./lib/helpTopics";
import { incrementTableValidator } from "./lib/increment";
import {
  driveValidator,
  imageAnglesValidator,
  photoAngleValidator,
  sellerTypeValidator,
} from "./lib/lotSpecs";
import {
  provinceValidator,
  sellerResponseTimeValidator,
} from "./lib/provinces";
import {
  notificationCategoryValidator,
  notificationKindValidator,
  notificationSnapshotValidator,
  notificationTargetValidator,
} from "./lib/notificationSpecs";
import { profileFlagReasonValidator } from "./lib/reportReasons";
import { photoSizesValidator } from "./lib/uploads";
import { reserveChoiceValidator } from "./lib/reserve";
import {
  webhookEventArgs,
  webhookEventTypeValidator,
} from "./lib/webhookValidators";
import {
  creditKindValidator,
  invoiceHoldReasonValidator,
  invoiceLotValidator,
  invoiceRoleValidator,
  invoiceSeriesValidator,
  invoiceSupplierValidator,
} from "./lib/invoiceValidators";

export default defineSchema({
  // AgriBid Tables
  equipmentCategories: defineTable({
    name: v.string(),
    isActive: v.boolean(),
  }).index("by_name", ["name"]),

  equipmentMetadata: defineTable({
    make: v.string(),
    models: v.array(v.string()),
    categoryId: v.optional(v.id("equipmentCategories")),
    category: v.optional(v.string()), // legacy field
    isActive: v.optional(v.boolean()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_make", ["make"])
    .index("by_category", ["categoryId"])
    .index("by_isActive", ["isActive"]),

  auctions: defineTable({
    location: v.optional(v.string()),
    title: v.string(),
    description: v.optional(v.string()),
    bannerImage: v.optional(v.id("_storage")),
    startTime: v.number(),
    endTime: v.number(),
    status: v.union(
      v.literal("draft"),
      v.literal("published"),
      v.literal("closed")
    ),
    // Auction-wide defaults, inherited by lots unless a lot overrides at assignment time (see task 5 / fees rework)
    defaultBuyerPremiumPct: v.optional(v.number()),
    defaultSellerCommissionPct: v.optional(v.number()),
    // Bid increments by price band (`lib/increment`, ADR 0042). Unset: every
    // lot uses its own `minIncrement`. Frozen once bidding opens.
    incrementTable: v.optional(incrementTableValidator),
    // Gap between lot closes, in lot-number order (`lib/lotClose`, ADR 0044).
    // Unset: every lot closes at `endTime`. Frozen once bidding opens.
    lotCloseGapSeconds: v.optional(v.number()),
    createdBy: v.string(), // admin userId
    // Stable key of a demo catalogue sale (stored values start with `wbt:`,
    // see `lib/demoData`). Never set on a real sale.
    seedId: v.optional(v.string()),
    // Marks demo data and says where the sale sits on the demo timeline (see
    // `saleWindow`). Only sales with this are re-timed and reset (`demo.ts`).
    demoRole: v.optional(
      v.union(v.literal("live"), v.literal("upcoming"), v.literal("closed"))
    ),
    // 1 = the newest closed demo sale; 0 for live and upcoming sales.
    demoOrder: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_seedId", ["seedId"])
    .index("by_status", ["status"])
    .index("by_startTime", ["startTime"])
    .index("by_status_startTime", ["status", "startTime"])
    .index("by_status_endTime", ["status", "endTime"])
    .searchIndex("search_title", {
      searchField: "title",
      filterFields: ["status"],
    }),

  lots: defineTable({
    title: v.string(),
    make: v.string(),
    model: v.string(),
    year: v.number(),
    operatingHours: v.number(),
    location: v.string(),
    categoryId: v.optional(v.id("equipmentCategories")),
    reservePrice: v.number(),
    /** Sell wizard: "Set a reserve" or "No reserve" (absent on older lots). */
    reserveChoice: v.optional(reserveChoiceValidator),
    startingPrice: v.number(),
    currentPrice: v.number(),
    minIncrement: v.number(),
    settledAt: v.optional(v.number()), // When the lot was settled (sold/unsold)
    durationDays: v.optional(v.number()),
    sellerId: v.string(),
    // `live` is not stored: liveness is derived at query time from `auctionId` + the parent auction's window.
    status: v.union(
      v.literal("draft"),
      v.literal("pending_review"),
      v.literal("approved"),
      v.literal("assigned"),
      // Closed with bids but the reserve was not met: the seller has until
      // `considerationDeadline` to accept the top bid (-> sold) or decline
      // (-> unsold; also what happens when the deadline passes).
      v.literal("under_consideration"),
      v.literal("sold"),
      v.literal("unsold"),
      v.literal("rejected")
    ),
    // Deadline (ms) of the seller's decision while `under_consideration`.
    considerationDeadline: v.optional(v.number()),
    auctionId: v.optional(v.id("auctions")),
    // Bids before this assignment belong to an earlier sale of the same lot.
    saleAssignedAt: v.optional(v.number()),
    // Sequential number within the parent sale, assigned on auction assignment
    // from a monotonic per-auction counter. Stable; cleared when `auctionId` is.
    lotNumber: v.optional(v.number()),
    // South African province the equipment is located in (seller-set, admin-editable).
    province: v.optional(provinceValidator),
    // When the "closing in 1 hour" alert went out to this lot's watchers (once per lot).
    closingSoonNotifiedAt: v.optional(v.number()),
    // Set while a lot with many watchers is only partly alerted: the `_creationTime` of the last watchlist row done. Cleared on completion.
    closingSoonCursor: v.optional(v.number()),
    extendedEndTime: v.optional(v.number()), // Soft-close end; read close times with `lib/lotClose`.
    // Snapshot of the parent auction's fee defaults at assignment time, so later auction edits don't change an already-assigned lot's fees.
    resolvedBuyerPremiumPct: v.optional(v.number()),
    resolvedSellerCommissionPct: v.optional(v.number()),
    // Where `resolvedSellerCommissionPct` came from. Only "auction" exists: the
    // snapshot is the single seller commission (active seller % platformFees
    // rows are ignored). Undefined on legacy lots (their snapshot also came
    // from the auction). There is no platform commission default.
    commissionSource: v.optional(v.literal("auction")),
    // Where `resolvedBuyerPremiumPct` came from. "auction": the snapshot is the
    // single buyer premium (active buyer % platformFees rows are ignored).
    // "platform": informational only (kept for audit and as the display
    // fallback for legacy settled lots with no ledger row); live estimates and
    // settlement use active buyer % fee rows if any, else the platform default
    // read at that moment, and settlement persists it to `lotFees`. Undefined on
    // legacy lots (a legacy snapshot always came from the auction).
    premiumSource: v.optional(
      v.union(v.literal("auction"), v.literal("platform"))
    ),
    // Seller VAT status/type snapshotted from the seller profile at assignment.
    // Neither changes any amount (VAT is only on AgriBid's fees, ADR 0017); the
    // type drives the public "Dealer" / "Private seller" label. Profile edits
    // then only affect future assignments; admins can correct a lot via
    // adminSetLotSellerVat.
    sellerVatRegistered: v.optional(v.boolean()),
    sellerType: v.optional(sellerTypeValidator),
    winnerId: v.optional(v.union(v.string(), v.null())),
    images: v.union(
      v.object({
        front: v.optional(v.string()), // storageId
        engine: v.optional(v.string()), // storageId
        cabin: v.optional(v.string()), // storageId
        rear: v.optional(v.string()), // storageId
        additional: v.optional(v.array(v.string())), // array of storageIds
      }),
      v.array(v.string()) // legacy format
    ),
    // Machine specs (all optional; existing lots are grandfathered).
    powerKw: v.optional(v.number()),
    drive: v.optional(driveValidator),
    transmission: v.optional(v.string()),
    frontTyrePct: v.optional(v.number()), // tread remaining, 0-100
    rearTyrePct: v.optional(v.number()), // tread remaining, 0-100
    serialNumber: v.optional(v.string()),
    coldStartVideo: v.optional(v.id("_storage")),
    // Small versions of photos, keyed by the photo's ref exactly as `images`
    // holds it. Internal: no query returns it (`lib/photoSizes`).
    photoSizes: v.optional(v.record(v.string(), photoSizesValidator)),
    // Fixed-shot-list angle per photo, keyed by the photo's storage id / URL.
    imageAngles: v.optional(imageAnglesValidator),
    description: v.optional(v.string()),
    // What search matches: title, make, model, year, category name and
    // description, all public (`lib/lotSearchText`, ADR 0045). Unset on rows
    // from before the backfill.
    searchText: v.optional(v.string()),
    conditionReportUrl: v.optional(v.id("_storage")), // PDF storage ID
    isExtended: v.optional(v.boolean()),
    hiddenByFlags: v.optional(v.boolean()),
    // When flags hid the lot. Dismissing a flag restores only a lot that was
    // not withdrawn or sent again since (submittedAt still before this).
    hiddenByFlagsAt: v.optional(v.number()),
    seedId: v.optional(v.string()),
    conditionChecklist: v.optional(
      v.object({
        engine: v.boolean(),
        hydraulics: v.boolean(),
        tires: v.boolean(),
        serviceHistory: v.boolean(),
        notes: v.optional(v.string()),
      })
    ),
    createdAt: v.optional(v.number()),
    // Last seller save (wizard "Draft saved <time>"); unset on older lots.
    updatedAt: v.optional(v.number()),
    // Where the machine stands: AES-GCM ciphertext of the JSON address
    // `{ line, town, postalCode?, province }` (lib/lotAddress.ts, ADR 0017).
    // Owner-only until the buyer's payment is confirmed; never returned by a
    // lot query. Town and province are copied to `location` / `province`.
    collectionAddress: v.optional(v.string()),
    // Admin's reason when the lot was not approved (shown to the seller only),
    // and when. Cleared when the seller sends the lot again.
    rejectionReason: v.optional(v.string()),
    rejectedAt: v.optional(v.number()),
    reviewedBy: v.optional(v.string()),
    reviewedAt: v.optional(v.number()),
    reviewDecision: v.optional(
      v.union(v.literal("approved"), v.literal("returned"))
    ),
    flaggedPhotoAngles: v.optional(v.array(photoAngleValidator)),
    // When the seller last sent the lot for approval. The admin's approve or
    // reject passes the value it showed, so a lot withdrawn and sent again
    // while the admin was reading cannot be approved unseen.
    submittedAt: v.optional(v.number()),
  })
    .index("by_status", ["status"])
    .index("by_seller", ["sellerId"])
    .index("by_status_and_submittedAt", ["status", "submittedAt"])
    .index("by_status_and_rejectedAt", ["status", "rejectedAt"])
    .index("by_status_and_hiddenByFlags_and_hiddenByFlagsAt", [
      "status",
      "hiddenByFlags",
      "hiddenByFlagsAt",
    ])
    .index("by_reviewDecision_and_reviewedAt", ["reviewDecision", "reviewedAt"])
    .index("by_winner", ["winnerId"])
    .index("by_seller_status", ["sellerId", "status"])
    // Public seller reads leave out lots hidden by reports in the index, so
    // those cannot use up a capped read.
    .index("by_sellerId_and_status_and_hiddenByFlags", [
      "sellerId",
      "status",
      "hiddenByFlags",
    ])
    .index("by_category", ["categoryId"])
    .index("by_seedId", ["seedId"])
    .index("by_status_make", ["status", "make"])
    .index("by_status_year", ["status", "year"])
    .index("by_status_settledAt", ["status", "settledAt"])
    // Sold-price history by make and model, newest sale first (ADR 0049).
    .index("by_status_and_make_and_settledAt", ["status", "make", "settledAt"])
    .index("by_status_and_make_and_model_and_settledAt", [
      "status",
      "make",
      "model",
      "settledAt",
    ])
    .index("by_auctionId", ["auctionId"])
    .index("by_auctionId_lotNumber", ["auctionId", "lotNumber"])
    .index("by_status_auctionId", ["status", "auctionId"])
    // Expiry settlement: the due lots of a sale (no extension sorts first, and
    // in a staggered sale those are then due in lot-number order).
    .index("by_status_and_auctionId_and_extendedEndTime_and_lotNumber", [
      "status",
      "auctionId",
      "extendedEndTime",
      "lotNumber",
    ])
    .index("by_status_considerationDeadline", [
      "status",
      "considerationDeadline",
    ])
    .index("by_seller_createdAt", ["sellerId", "createdAt"])
    // Abandoned-draft cleanup: drafts by last seller save (unset on old rows).
    .index("by_status_and_updatedAt", ["status", "updatedAt"])
    // The Sell wizard resumes the seller's most recently saved draft.
    .index("by_sellerId_and_status_and_updatedAt", [
      "sellerId",
      "status",
      "updatedAt",
    ])
    // My listings search by lot number (numbers repeat across sales).
    .index("by_sellerId_and_lotNumber_and_status", [
      "sellerId",
      "lotNumber",
      "status",
    ])
    // My listings search by title, scoped to the seller and (per tab) status.
    .searchIndex("search_title_by_seller", {
      searchField: "title",
      filterFields: ["sellerId", "status"],
    })
    .searchIndex("search_title", {
      searchField: "title",
      filterFields: ["status"],
    })
    .searchIndex("search_title_simple", {
      searchField: "title",
    })
    // Public lot search beyond the title (ADR 0045).
    .searchIndex("search_text", {
      searchField: "searchText",
      filterFields: ["status", "categoryId", "make", "auctionId"],
    })
    .searchIndex("search_make_model", {
      searchField: "make",
      filterFields: ["status", "model"],
    }),

  // Lot flagging system for community moderation
  // Who uploaded each lot file (photo, condition report, cold start video)
  // and which lot it is on. A lot only takes its seller's own uploads, and
  // deleting a lot only deletes files it owns. Files from before this table
  // have no row and are never deleted by lot cleanup.
  uploads: defineTable({
    storageId: v.id("_storage"),
    userId: v.string(),
    kind: v.union(
      v.literal("lot_photo"),
      v.literal("condition_report"),
      v.literal("cold_start_video"),
      v.literal("ticket_photo"),
      v.literal("sale_banner")
    ),
    lotId: v.optional(v.id("lots")),
    ticketId: v.optional(v.id("supportTickets")),
    // The kind the file's own bytes were checked as (`uploadChecks`). A file
    // can't be newly attached without it.
    checkedAs: v.optional(
      v.union(
        v.literal("lot_photo"),
        v.literal("condition_report"),
        v.literal("cold_start_video"),
        v.literal("sale_banner")
      )
    ),
    // On an original photo's row: the small versions made from it.
    photoSizes: v.optional(photoSizesValidator),
    // On a small version's row: the original's row. A version is never
    // attached as a photo, video or report in its own right.
    versionOf: v.optional(v.id("uploads")),
    createdAt: v.number(),
  })
    .index("by_storageId", ["storageId"])
    .index("by_lotId_and_ticketId", ["lotId", "ticketId"]),

  // Where each of the orphan sweep's walks over `uploads` has got to.
  storageSweepState: defineTable({
    walk: v.union(v.literal("unattached"), v.literal("all")),
    after: v.number(),
  }).index("by_walk", ["walk"]),

  // Files the orphan sweep found unused. A later scan, after a minimum gap,
  // deletes them only if they are still unused (convex/storageCleanup.ts).
  storageSweepCandidates: defineTable({
    storageId: v.id("_storage"),
    firstSeenAt: v.number(),
  })
    .index("by_storageId", ["storageId"])
    .index("by_firstSeenAt", ["firstSeenAt"]),

  lotFlags: defineTable({
    lotId: v.id("lots"),
    reporterId: v.string(),
    reason: v.union(
      v.literal("misleading"),
      v.literal("inappropriate"),
      v.literal("suspicious"),
      v.literal("other")
    ),
    details: v.optional(v.string()),
    status: v.union(
      v.literal("pending"),
      v.literal("reviewed"),
      v.literal("dismissed")
    ),
    createdAt: v.number(),
  })
    .index("by_lot", ["lotId"])
    .index("by_reporter", ["reporterId"])
    .index("by_status", ["status"])
    .index("by_lot_status", ["lotId", "status"]),

  // Profile reporting system for community moderation
  profileFlags: defineTable({
    reportedUserId: v.string(),
    reporterId: v.string(),
    // New reports use the current reasons; the retired literals stay in the
    // validator for rows written before the seller page rework.
    reason: profileFlagReasonValidator,
    details: v.optional(v.string()),
    status: v.union(
      v.literal("pending"),
      v.literal("reviewed"),
      v.literal("dismissed")
    ),
    adminNotes: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_reported_user", ["reportedUserId"])
    .index("by_reporter", ["reporterId"])
    .index("by_status", ["status"])
    .index("by_reported_status", ["reportedUserId", "status"])
    .index("by_reporter_createdAt", ["reporterId", "createdAt"]),

  // Seller reviews left by lot winners
  reviews: defineTable({
    lotId: v.id("lots"),
    reviewerId: v.string(), // buyer userId (the auction winner)
    revieweeId: v.string(), // seller userId
    rating: v.number(), // integer 1-5, validated in the mutation handler
    comment: v.optional(v.string()),
    response: v.optional(v.object({ text: v.string(), createdAt: v.number() })), // Seller's single response to the review
    createdAt: v.number(),
  })
    .index("by_reviewee", ["revieweeId"])
    .index("by_reviewee_createdAt", ["revieweeId", "createdAt"])
    .index("by_lot_reviewer", ["lotId", "reviewerId"])
    .index("by_reviewer_createdAt", ["reviewerId", "createdAt"]),

  bids: defineTable({
    lotId: v.id("lots"),
    bidderId: v.string(),
    amount: v.number(),
    timestamp: v.number(),
    saleAssignedAt: v.optional(v.number()),
    status: v.optional(v.union(v.literal("valid"), v.literal("voided"))), // Bid integrity
    // Set on an automatic bid at the same amount as the bid it answers: it was
    // made for an earlier maximum, so it ranks first (ADR 0042).
    winsTie: v.optional(v.boolean()),
  })
    .index("by_lot", ["lotId", "timestamp"])
    .index("by_lot_amount", ["lotId", "amount"])
    .index("by_lotId_and_saleAssignedAt", ["lotId", "saleAssignedAt"])
    .index("by_lotId_and_saleAssignedAt_and_status_and_amount_and_timestamp", [
      "lotId",
      "saleAssignedAt",
      "status",
      "amount",
      "timestamp",
    ])
    .index("by_bidder", ["bidderId"])
    .index("by_bidder_lot", ["bidderId", "lotId"])
    .index("by_bidder_timestamp", ["bidderId", "timestamp"])
    .index("by_timestamp", ["timestamp"]),

  // A bidder's "Bidder N" number on a lot (ADR 0038). Private: the public bid
  // history returns only the label. Written by `insertBid` with the bid.
  lotBidders: defineTable({
    lotId: v.id("lots"),
    bidderId: v.string(),
    number: v.number(),
  })
    .index("by_lotId_and_bidderId", ["lotId", "bidderId"])
    .index("by_lotId_and_number", ["lotId", "number"]),

  // Per-user bid cooldown state (issue #283). One row per user, keyed by the
  // same string userId used across the app (profile.userId / auth user id —
  // there is no "users" table; ids are strings, see convex/lib/auth.ts).
  bidCooldowns: defineTable({
    userId: v.string(),
    lastBidAt: v.number(),
  }).index("by_userId", ["userId"]),

  // Per-user write limits (lib/rateLimit): one row per user and action,
  // holding the current window and the calls made in it.
  rateLimits: defineTable({
    userId: v.string(),
    action: v.string(),
    windowStart: v.number(),
    count: v.number(),
  }).index("by_userId_and_action", ["userId", "action"]),

  // A standing proxy is scoped to the lot's sale assignment it was given in
  // (`lots.saleAssignedAt`, ADR 0026). Rows without the field were written before
  // stamping. On a legacy lot with no stamp they rank. On a stamped lot one ranks
  // only if its owner wrote it at or after the assignment (`updatedAt`). Assigning
  // a lot deletes its unstamped rows that no longer stand, and re-arming replaces
  // a row from another assignment instead of patching it.
  proxy_bids: defineTable({
    lotId: v.id("lots"),
    bidderId: v.string(),
    maxBid: v.number(),
    updatedAt: v.number(),
    saleAssignedAt: v.optional(v.number()),
  })
    .index("by_lot", ["lotId"])
    .index("by_bidder_lot", ["bidderId", "lotId"])
    .index("by_lotId_and_saleAssignedAt_and_maxBid", [
      "lotId",
      "saleAssignedAt",
      "maxBid",
    ]),

  // Application Profiles (Links Auth User to App Metadata)
  profiles: defineTable({
    userId: v.string(),
    name: v.optional(v.string()),
    email: v.optional(v.string()),
    role: v.union(v.literal("buyer"), v.literal("seller"), v.literal("admin")),
    isVerified: v.boolean(),
    kycStatus: v.optional(
      v.union(
        v.literal("pending"),
        v.literal("verified"),
        v.literal("rejected")
      )
    ),
    kycDocuments: v.optional(v.array(v.id("_storage"))), // storageIds
    // True once every file in `kycDocuments` is AES-GCM encrypted (R1b migration).
    kycDocumentsEncrypted: v.optional(v.boolean()),
    kycRejectionReason: v.optional(v.string()),
    firstName: v.optional(v.string()), // Encrypted PII
    lastName: v.optional(v.string()), // Encrypted PII
    idNumber: v.optional(v.string()), // Encrypted PII
    kycEmail: v.optional(v.string()), // Encrypted PII
    bio: v.optional(v.string()),
    phoneNumber: v.optional(v.string()), // Encrypted PII
    companyName: v.optional(v.string()),
    // Where a winning buyer collects the lot. Encrypted PII; shown to the
    // winner only after an admin confirms their payment.
    collectionAddress: v.optional(v.string()),
    // What the user wants printed on their own tax invoices, where it differs
    // from their profile (ADR 0068). All encrypted PII; used for invoices only,
    // so KYC details and the public seller name are never changed by them.
    invoiceName: v.optional(v.string()),
    invoiceStreetAddress: v.optional(v.string()),
    invoiceTown: v.optional(v.string()),
    invoicePostalCode: v.optional(v.string()),
    invoiceVatNumber: v.optional(v.string()),
    location: v.optional(v.string()),
    // Seller VAT status and type (seller- or admin-set). VAT status is kept for
    // the seller's own records and changes no amount (ADR 0017); the type
    // drives the public "Dealer" / "Private seller" label.
    vatRegistered: v.optional(v.boolean()),
    sellerType: v.optional(sellerTypeValidator),
    // Admin-set: how quickly this seller usually replies (public copy).
    sellerResponseTime: v.optional(sellerResponseTimeValidator),
    // Registration (R1): all optional so existing profiles stay valid.
    idType: v.optional(v.union(v.literal("sa_id"), v.literal("passport"))),
    fullName: v.optional(v.string()), // Encrypted PII
    passportNumber: v.optional(v.string()), // Encrypted PII
    countryOfIssue: v.optional(v.string()), // Plain text, max 56
    streetAddress: v.optional(v.string()), // Encrypted PII
    town: v.optional(v.string()), // Encrypted PII
    postalCode: v.optional(v.string()), // Encrypted PII
    registrationSubmittedAt: v.optional(v.number()),
    // Written once, when a registration first clears to bid (documents, plus
    // the deposit when it is on). `0` means it cleared before this was
    // recorded (`migrations:backfillRegistrationCleared`).
    registrationClearedAt: v.optional(v.number()),
    // The lot the buyer last started registering from, so approval can lead
    // back to it. Only a lot they could see is stored; no backfill.
    registrationLotId: v.optional(v.id("lots")),
    // Suspension (admin-set, all three set or none). A suspended account
    // cannot bid, hold a proxy that bids, or send lots (ADR 0030).
    suspendedAt: v.optional(v.number()),
    suspendedBy: v.optional(v.string()),
    suspensionReason: v.optional(v.string()), // Admins only
    emailVerified: v.optional(v.boolean()),
    phoneVerified: v.optional(v.boolean()),
    bankingVerified: v.optional(v.boolean()),
    taxNumberVerified: v.optional(v.boolean()),
    // Seller page: the name buyers see (company, else "Thandi N.") and its URL
    // slug. Set by `assignSellerSlug`; a slug is kept once set, and an old one
    // moves to `sellerSlugRedirects` when the name changes.
    publicName: v.optional(v.string()),
    slug: v.optional(v.string()),
    // About text moderation: `bio` is the live, approved text. An edit waits in
    // `bioPending` until an admin approves or rejects it.
    bioPending: v.optional(v.string()),
    bioStatus: v.optional(
      v.union(
        v.literal("pending"),
        v.literal("approved"),
        v.literal("rejected")
      )
    ),
    bioRejectionReason: v.optional(v.string()),
    bioSubmittedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_kycStatus", ["kycStatus"])
    .index("by_role", ["role"])
    .index("by_isVerified", ["isVerified"])
    .index("by_slug", ["slug"])
    .index("by_bioStatus_and_bioSubmittedAt", ["bioStatus", "bioSubmittedAt"])
    .index("by_registrationClearedAt", ["registrationClearedAt"]),

  // Old seller slugs after a rename, so shared links keep working. A slug here
  // is never handed to another user.
  sellerSlugRedirects: defineTable({
    slug: v.string(),
    userId: v.string(),
    createdAt: v.number(),
  }).index("by_slug", ["slug"]),

  // Registration documents (one row per user and kind; a replacement updates the row).
  registrationDocuments: defineTable({
    userId: v.string(),
    kind: v.union(
      v.literal("id_front"),
      v.literal("id_back"),
      v.literal("passport_photo"),
      v.literal("proof_of_address")
    ),
    storageId: v.id("_storage"),
    fileName: v.string(),
    fileSize: v.number(),
    // Real MIME type of the file. The stored blob is encrypted octet-stream.
    // Optional only so rows created before R1b stay valid; the migration fills it.
    contentType: v.optional(v.string()),
    // True when the stored blob is AES-GCM encrypted; unset on pre-R1b rows.
    encrypted: v.optional(v.boolean()),
    status: v.union(
      v.literal("pending"),
      v.literal("approved"),
      v.literal("rejected")
    ),
    rejectionReason: v.optional(v.string()),
    uploadedAt: v.number(),
    reviewedAt: v.optional(v.number()),
    reviewedBy: v.optional(v.string()),
  })
    .index("by_userId_and_kind", ["userId", "kind"])
    .index("by_storageId", ["storageId"])
    .index("by_status_and_uploadedAt", ["status", "uploadedAt"]),

  // Registration deposit (manual EFT). One row per user; the reference is permanent.
  // Plain files the R1b migration still has to delete (queued in the same
  // transaction that swaps the ids, so a crash can never orphan them).
  pendingPlainDeletes: defineTable({
    storageId: v.id("_storage"),
    source: v.union(v.literal("kyc"), v.literal("registration")),
    createdAt: v.number(),
  }).index("by_createdAt", ["createdAt"]),

  registrationDeposits: defineTable({
    userId: v.string(),
    reference: v.string(),
    status: v.union(
      v.literal("awaiting"),
      v.literal("paid_claimed"),
      v.literal("received"),
      // The buyer asked for the deposit back; it no longer counts for bidding.
      v.literal("refund_requested"),
      v.literal("refunded")
    ),
    amount: v.number(),
    paidClaimedAt: v.optional(v.number()),
    receivedAt: v.optional(v.number()),
    refundRequestedAt: v.optional(v.number()),
    receivedAmount: v.optional(v.number()),
    markedReceivedBy: v.optional(v.string()),
    refundedAt: v.optional(v.number()),
    refundedBy: v.optional(v.string()),
    // The lot whose payment this deposit was credited against (once only).
    creditedLotId: v.optional(v.id("lots")),
    creditedAt: v.optional(v.number()),
    // How much of the deposit that payment used (the rest can be refunded).
    creditedAmount: v.optional(v.number()),
    // What was refunded: the whole deposit, or the part not credited to a lot.
    refundedAmount: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_reference", ["reference"])
    .index("by_status_and_updatedAt", ["status", "updatedAt"])
    /** Accounting export: deposits by the date they were raised (ADR 0046). */
    .index("by_createdAt", ["createdAt"])
    // Admin Today: the oldest claims and refund requests, by the time shown as
    // their age (`updatedAt` moves for unrelated reasons).
    .index("by_status_and_paidClaimedAt", ["status", "paidClaimedAt"])
    .index("by_status_and_refundRequestedAt", ["status", "refundRequestedAt"]),

  // One payment record per won lot (manual EFT). The reference is permanent and
  // never collides with a registration deposit reference.
  lotPayments: defineTable({
    lotId: v.id("lots"),
    buyerId: v.string(),
    sellerId: v.string(),
    reference: v.string(),
    bid: v.number(),
    premium: v.number(),
    vat: v.number(),
    total: v.number(),
    depositCredit: v.number(),
    amountDue: v.number(),
    /** VAT rate (15 = 15%) `vat` was worked out at. Unset on older rows. */
    vatRatePct: v.optional(v.number()),
    /**
     * The buyer's premium as a fraction (0.12), stored only when `premium` is
     * exactly that share of the bid (no fixed buyer fees).
     */
    premiumRate: v.optional(v.number()),
    // Legacy: the seller's VAT kind when VAT on the bid depended on it. No
    // longer written (VAT is only on the premium, ADR 0017); optional so any
    // older row still validates. Remove once no row has it.
    vatKind: v.optional(v.union(v.literal("vat"), v.literal("private"))),
    status: v.union(
      v.literal("awaiting"),
      v.literal("paid_claimed"),
      v.literal("confirmed")
    ),
    payBy: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
    paidClaimedAt: v.optional(v.number()),
    confirmedAt: v.optional(v.number()),
    confirmedBy: v.optional(v.string()),
    // When the pay-by reminder went out: once per deadline (an extension clears it).
    reminderSentAt: v.optional(v.number()),
    // When the buyer collects, as recorded by the seller after payment is
    // confirmed (My listings "Collection arranged"), and when it was recorded.
    collectionAt: v.optional(v.number()),
    collectionRecordedAt: v.optional(v.number()),
  })
    .index("by_lotId", ["lotId"])
    .index("by_reference", ["reference"])
    .index("by_buyerId_and_status", ["buyerId", "status"])
    .index("by_buyerId_and_createdAt", ["buyerId", "createdAt"])
    .index("by_status_and_updatedAt", ["status", "updatedAt"])
    /** Accounting export: payments by the date they were raised (ADR 0046). */
    .index("by_createdAt", ["createdAt"])
    .index("by_status_and_reminderSentAt_and_payBy", [
      "status",
      "reminderSentAt",
      "payBy",
    ])
    // Admin Today: the oldest buyer claims, which `updatedAt` cannot give
    // (it moves for unrelated reasons).
    .index("by_status_and_paidClaimedAt", ["status", "paidClaimedAt"])
    // Admin Today: unpaid payments past their deadline.
    .index("by_status_and_payBy", ["status", "payBy"]),

  // What AgriBid owes a seller for a sold lot (ADR 0021). One row per lot,
  // created when the buyer's payment is confirmed, with the amounts and due
  // date snapshotted then, so later setting changes never move them. An admin
  // marks it paid with the transfer date and reference.
  sellerPayouts: defineTable({
    lotId: v.id("lots"),
    paymentId: v.id("lotPayments"),
    sellerId: v.string(),
    /** Hammer price in rand. */
    salePrice: v.number(),
    /** Seller commission and other seller fees in rand, before VAT. */
    commission: v.number(),
    /** The commission as a fraction (0.08), when it is one percentage. */
    commissionRate: v.optional(v.number()),
    /** VAT rate (15 = 15%) charged on the commission only (ADR 0017). */
    vatRatePct: v.number(),
    vat: v.number(),
    /** salePrice - commission - vat. */
    payout: v.number(),
    status: v.union(v.literal("pending"), v.literal("paid")),
    /** When the buyer's payment was confirmed. */
    confirmedAt: v.number(),
    /** confirmedAt + the payout days setting at that moment. */
    dueAt: v.number(),
    paidAt: v.optional(v.number()),
    paidReference: v.optional(v.string()),
    paidBy: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_lotId", ["lotId"])
    .index("by_status_and_dueAt", ["status", "dueAt"])
    /** Accounting export: payouts by buyer payment confirmation (ADR 0046). */
    .index("by_createdAt", ["createdAt"])
    /** Paid history, newest transfer first (ADR 0023). */
    .index("by_status_and_paidAt", ["status", "paidAt"])
    .index("by_sellerId_and_status", ["sellerId", "status"]),

  // Numbered tax invoices and credit notes (ADR 0068). A row is written once
  // and never patched or deleted: keep for five years. No seed, reset or
  // account clean-up touches this table or `invoiceSequences`. Status is
  // derived from the rows that point back at it.
  invoiceDocuments: defineTable({
    series: invoiceSeriesValidator,
    number: v.string(),
    role: invoiceRoleValidator,
    /** The buyer's or seller's user id: who may read it. */
    recipientId: v.string(),
    paymentId: v.id("lotPayments"),
    lotId: v.id("lots"),
    issuedAt: v.number(),
    /** Snapshot of the business at issue. */
    supplier: invoiceSupplierValidator,
    /** Encrypted JSON of the recipient at issue (`InvoiceRecipient`). */
    recipient: v.string(),
    lot: invoiceLotValidator,
    description: v.string(),
    amountExVat: v.number(),
    vatRatePct: v.number(),
    vat: v.number(),
    total: v.number(),
    paymentReference: v.string(),
    /** When the buyer's payment was confirmed. */
    paidAt: v.number(),
    hammerPrice: v.number(),
    /** Seller documents: what the seller is paid after this fee. */
    netPayout: v.optional(v.number()),
    /** Credit notes: the invoice they reduce, why, and the admin's reason. */
    creditsId: v.optional(v.id("invoiceDocuments")),
    creditKind: v.optional(creditKindValidator),
    reason: v.optional(v.string()),
    /** Corrected invoices: the invoice this one replaces. */
    replacesId: v.optional(v.id("invoiceDocuments")),
  })
    .index("by_number", ["number"])
    .index("by_paymentReference", ["paymentReference"])
    .index("by_paymentId_and_role_and_series", ["paymentId", "role", "series"])
    .index("by_lotId_and_recipientId", ["lotId", "recipientId"])
    .index("by_creditsId", ["creditsId"])
    .index("by_replacesId", ["replacesId"]),

  // Invoices that are due but could not be issued yet, with why.
  invoiceWaiting: defineTable({
    paymentId: v.id("lotPayments"),
    lotId: v.id("lots"),
    role: invoiceRoleValidator,
    recipientId: v.string(),
    reason: invoiceHoldReasonValidator,
    confirmedAt: v.number(),
    /** confirmedAt + 21 days. */
    dueAt: v.number(),
  })
    .index("by_paymentId_and_role", ["paymentId", "role"])
    .index("by_recipientId_and_lotId", ["recipientId", "lotId"])
    .index("by_dueAt", ["dueAt"]),

  // Prefix and next number of each series. Not `counters`, which seeds clear.
  // A row appears on the first issue or the first admin edit.
  invoiceSequences: defineTable({
    series: invoiceSeriesValidator,
    prefix: v.string(),
    next: v.number(),
    /** Set by the first issued document: prefix and number are then locked. */
    firstIssuedAt: v.optional(v.number()),
  }).index("by_series", ["series"]),

  // New Admin Features
  auditLogs: defineTable({
    adminId: v.string(),
    action: v.string(),
    targetId: v.optional(v.string()),
    targetType: v.optional(v.string()),
    details: v.optional(v.string()),
    targetCount: v.optional(v.number()),
    timestamp: v.number(),
  })
    .index("by_action_and_targetId_and_details", [
      "action",
      "targetId",
      "details",
    ])
    .index("by_timestamp", ["timestamp"])
    .index("by_adminId", ["adminId"]),

  supportTickets: defineTable({
    userId: v.string(),
    lotId: v.optional(v.id("lots")),
    subject: v.string(),
    message: v.string(),
    status: v.union(
      v.literal("open"),
      v.literal("resolved"),
      v.literal("closed")
    ),
    priority: v.optional(
      v.union(v.literal("low"), v.literal("medium"), v.literal("high"))
    ),
    topic: v.optional(ticketTopicValidator),
    reference: v.optional(v.string()),
    previousReference: v.optional(v.string()),
    lastReplyAt: v.optional(v.number()),
    replyCount: v.optional(v.number()),
    lastReadAt: v.optional(v.number()),
    closedAt: v.optional(v.number()),
    photo: v.optional(
      v.object({
        storageId: v.id("_storage"),
        contentType: ticketPhotoTypeValidator,
      })
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
    resolvedBy: v.optional(v.string()), // adminId
  })
    .index("by_status", ["status"])
    .index("by_user", ["userId"])
    .index("by_updatedAt", ["updatedAt"])
    .index("by_user_updatedAt", ["userId", "updatedAt"])
    .index("by_user_status_updatedAt", ["userId", "status", "updatedAt"])
    .index("by_status_createdAt", ["status", "createdAt"])
    .index("by_status_closedAt", ["status", "closedAt"])
    .index("by_user_createdAt", ["userId", "createdAt"]),

  supportTicketMessages: defineTable({
    ticketId: v.id("supportTickets"),
    authorId: v.string(),
    authorRole: v.union(v.literal("customer"), v.literal("admin")),
    body: v.string(),
    createdAt: v.number(),
    attachment: v.optional(v.id("_storage")),
  })
    .index("by_ticket_createdAt", ["ticketId", "createdAt"])
    .index("by_author_role_createdAt", ["authorId", "authorRole", "createdAt"]),

  // Public "Request a transport quote" form (guests allowed). Admin-only reads.
  transportQuoteRequests: defineTable({
    userId: v.optional(v.string()),
    lotId: v.optional(v.id("lots")),
    lotLabel: v.optional(v.string()),
    pickup: v.string(),
    deliveryTown: v.string(),
    deliveryProvince: provinceValidator,
    name: v.string(),
    phone: v.string(), // normalised with +27 prefix, plain text (admin-only, rate-limit index)
    notes: v.optional(v.string()),
    status: v.union(v.literal("new"), v.literal("handled")),
    createdAt: v.number(),
    handledBy: v.optional(v.string()),
    handledAt: v.optional(v.number()),
  })
    .index("by_phone_and_createdAt", ["phone", "createdAt"])
    .index("by_userId_and_createdAt", ["userId", "createdAt"])
    .index("by_createdAt", ["createdAt"])
    .index("by_status_and_createdAt", ["status", "createdAt"]),

  notifications: defineTable({
    recipientId: v.string(), // "all" for announcements
    type: v.union(
      v.literal("info"),
      v.literal("success"),
      v.literal("warning"),
      v.literal("error"),
      v.literal("support_reply")
    ),
    title: v.string(),
    message: v.string(),
    link: v.optional(v.string()),
    isRead: v.boolean(),
    createdAt: v.number(),
    // Structured fields (ADR 0024). Optional so rows written before they
    // existed stay valid; those rows only show under "All" and open by link.
    kind: v.optional(notificationKindValidator),
    category: v.optional(notificationCategoryValidator),
    target: v.optional(notificationTargetValidator),
    snapshot: v.optional(notificationSnapshotValidator),
    /** Identifies the event so a retried write creates no second row. */
    eventKey: v.optional(v.string()),
  })
    .index("by_recipient", ["recipientId", "isRead"])
    .index("by_recipient_createdAt", ["recipientId", "createdAt"])
    .index("by_recipient_isRead_createdAt", [
      "recipientId",
      "isRead",
      "createdAt",
    ])
    .index("by_recipient_category_createdAt", [
      "recipientId",
      "category",
      "createdAt",
    ])
    // Unread rows of one category: the chip counts read each category's own
    // rows (not the oldest unread rows overall), and the new-only view pages it.
    .index("by_recipientId_and_category_and_isRead_and_createdAt", [
      "recipientId",
      "category",
      "isRead",
      "createdAt",
    ])
    .index("by_recipient_eventKey", ["recipientId", "eventKey"]),

  readReceipts: defineTable({
    userId: v.string(),
    notificationId: v.id("notifications"),
    readAt: v.number(),
  })
    .index("by_user_notification", ["userId", "notificationId"])
    .index("by_notification", ["notificationId"]),

  // Per-user activity feed entries rendered in the profile "Recent Activity"
  // section (issue #220). KYC and role-change entries are private: they are
  // only returned to the profile owner (see convex/userActivity.ts).
  userActivity: defineTable({
    userId: v.string(),
    type: v.union(
      v.literal("account_created"),
      v.literal("verification_requested"),
      v.literal("verification_approved"),
      v.literal("verification_rejected"),
      v.literal("role_changed"),
      v.literal("listing_created"),
      v.literal("listing_sold"),
      v.literal("bid_placed"),
      v.literal("bid_won"),
      v.literal("payment_claimed")
    ),
    description: v.optional(v.string()),
    relatedId: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_userId_createdAt", ["userId", "createdAt"]),

  // Two-party buyer/seller messaging (issue #231). Every conversation is
  // strictly two-party, so participants are modelled as scalar buyerId/sellerId
  // fields (each indexed) rather than an array of participant ids — Convex
  // array-field indexes cannot do a "contains this user" lookup.
  conversations: defineTable({
    buyerId: v.string(),
    sellerId: v.string(),
    lotId: v.optional(v.id("lots")),
    lastMessageAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_buyer", ["buyerId", "lastMessageAt"])
    .index("by_seller", ["sellerId", "lastMessageAt"])
    .index("by_buyer_seller", ["buyerId", "sellerId"]),

  messages: defineTable({
    conversationId: v.id("conversations"),
    senderId: v.string(),
    content: v.string(),
    isRead: v.boolean(),
    createdAt: v.number(),
  })
    .index("by_conversation", ["conversationId", "createdAt"])
    .index("by_conversation_read", ["conversationId", "isRead"])
    .index("by_sender", ["senderId", "createdAt"]),

  watchlist: defineTable({
    userId: v.string(),
    lotId: v.id("lots"),
  })
    .index("by_user", ["userId"])
    .index("by_user_lot", ["userId", "lotId"])
    .index("by_lot", ["lotId"]),

  // Dedupe + rate-limit rows for the public lot view counter. One row per
  // (lot, viewer) pair; `viewerKey` is the signed-in user id or a client
  // session id. Purged daily (see cronJobs.purgeLotViewers).
  lotViewers: defineTable({
    lotId: v.id("lots"),
    viewerKey: v.string(),
    lastViewedAt: v.number(),
  })
    .index("by_lotId_and_viewerKey", ["lotId", "viewerKey"])
    .index("by_viewerKey_and_lastViewedAt", ["viewerKey", "lastViewedAt"])
    .index("by_lastViewedAt", ["lastViewedAt"]),

  // Dormant, rebuildable browse data. Never authoritative for visibility or bids.
  browseProjection: defineTable({
    lotId: v.id("lots"),
    saleId: v.id("auctions"),
    startsAt: v.number(),
    closesAt: v.number(),
  })
    .index("by_lotId", ["lotId"])
    .index("by_saleId_and_closesAt", ["saleId", "closesAt"]),

  // Precomputed engagement score per assigned lot of a live auction, rebuilt
  // every 5 minutes by `engagement.refreshEngagementScores` from the lot's
  // counters. Read by `getMostEngagedLots` so views never re-trigger it.
  // score = bids * 3 + watchers * 2 + log2(1 + views). `lotNumber` is
  // denormalised for the tie-break.
  engagementScores: defineTable({
    lotId: v.id("lots"),
    auctionId: v.id("auctions"),
    lotNumber: v.optional(v.number()),
    bids: v.number(),
    watchers: v.number(),
    views: v.number(),
    score: v.number(),
    updatedAt: v.number(),
  })
    .index("by_auctionId_and_score", ["auctionId", "score"])
    .index("by_lotId", ["lotId"]),

  // One continuation for the bounded stale engagement sweep. Recognized invalid cursors
  // are reset so an import or backend change cannot block score refreshes.
  engagementSweepState: defineTable({
    cursor: v.union(v.string(), v.null()),
  }),

  presence: defineTable({
    userId: v.string(),
    updatedAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_updatedAt", ["updatedAt"]),

  userPreferences: defineTable({
    userId: v.string(),
    viewMode: v.optional(v.union(v.literal("compact"), v.literal("detailed"))),
    sidebarOpen: v.optional(v.boolean()),
    defaultStatusFilter: v.optional(
      v.union(v.literal("active"), v.literal("closed"), v.literal("all"))
    ),
    defaultMake: v.optional(v.string()),
    defaultMinYear: v.optional(v.number()),
    defaultMaxYear: v.optional(v.number()),
    defaultMaxHours: v.optional(v.number()),
    defaultMinPrice: v.optional(v.number()),
    defaultMaxPrice: v.optional(v.number()),
    biddingRequireConfirmation: v.optional(v.boolean()),
    biddingProxyBidDefault: v.optional(v.boolean()),
    notificationsBidOutbid: v.optional(v.boolean()),
    notificationsWatchlistEnding: v.optional(
      v.union(
        v.literal("disabled"),
        v.literal("1h"),
        v.literal("3h"),
        v.literal("24h")
      )
    ),
    notificationsAuctionWon: v.optional(v.boolean()),
    notificationsSellerAuctionApproved: v.optional(v.boolean()),
    notificationsEmailEnabled: v.optional(v.boolean()),
    // The three push switches (unset = on): outbid and closing alerts for
    // watched lots, payment and collection notices for won lots, sale openings.
    notificationsWatchedLots: v.optional(v.boolean()),
    notificationsLotsWon: v.optional(v.boolean()),
    notificationsSalesOpening: v.optional(v.boolean()),
    updatedAt: v.number(),
  }).index("by_userId", ["userId"]),

  counters: defineTable({
    // e.g., "auctions", "profiles", "support", "announcements",
    // "lotNumber:<auctionId>" (last lot number issued), "lots:<auctionId>" (`total` = buyer-visible lots in the sale),"watchers:<lotId>" (`total`),
    // "views:<lotId>" (`total`), "bids:<lotId>" (`total` = valid bids) or
    // "anonviews:<lotId>" (`active` = hour bucket, `total` = anonymous views
    // counted in it).
    name: v.string(),
    total: v.number(),
    active: v.optional(v.number()),
    pending: v.optional(v.number()),
    verified: v.optional(v.number()),
    open: v.optional(v.number()),
    resolved: v.optional(v.number()),
    draft: v.optional(v.number()), // Support for draft counter
    soldCount: v.optional(v.number()),
    salesVolume: v.optional(v.number()),
    buyerTotal: v.optional(v.number()), // Aggregate of buyer fee amounts
    sellerTotal: v.optional(v.number()), // Aggregate of seller fee amounts
    updatedAt: v.number(),
  }).index("by_name", ["name"]),

  // Application Settings (Global configuration for limits, pagination, etc.)
  settings: defineTable({
    key: v.string(), // e.g., "pagination_limit", "max_results_cap"
    value: v.union(v.string(), v.number(), v.boolean()),
    description: v.optional(v.string()),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  // Last run and last failure of each background job (`convex/cronRegistry.ts`).
  cronStatus: defineTable({
    key: v.string(),
    // True when the newest recorded run threw.
    failing: v.boolean(),
    // Last successful run; written at most every 15 minutes while healthy.
    lastRunAt: v.optional(v.number()),
    lastFailureAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    // When an admin last switched the job from off to on.
    enabledAt: v.optional(v.number()),
  }).index("by_key", ["key"]),

  // One row per lot that failed to settle (ADR 0040). Removed once the lot is
  // no longer `assigned`; the admin list ignores rows not yet removed.
  settlementFailures: defineTable({
    lotId: v.id("lots"),
    firstFailedAt: v.number(),
    // When the failure was last written, not necessarily the newest one: the
    // job writes a row at most every 15 minutes.
    lastFailedAt: v.number(),
    // When the lot was last seen to still be failing-and-assigned; the clean-up
    // takes the longest unchecked rows first.
    checkedAt: v.number(),
    // How often the row has been written, so failed runs inside those 15
    // minutes are not counted.
    attempts: v.number(),
    // The first line of the newest written error, without the request id, up to
    // 300 characters. Shown to admins only.
    error: v.string(),
  })
    .index("by_lotId", ["lotId"])
    .index("by_lastFailedAt", ["lastFailedAt"])
    .index("by_checkedAt", ["checkedAt"]),

  // Public FAQ items — managed by admins, visible to all visitors
  faqItems: defineTable({
    question: v.string(),
    answer: v.string(),
    order: v.number(),
    isPublished: v.boolean(),
    topic: v.optional(faqTopicValidator),
    slug: v.optional(v.string()),
  })
    .index("by_slug", ["slug"])
    .index("by_order", ["order"])
    .index("by_published_order", ["isPublished", "order"]),

  // Legal pages (Terms, Privacy, PAIA manual) — admin-authored markdown, one
  // row per slug. Drafts are never served publicly (see convex/legal.ts).
  legalPages: defineTable({
    slug: v.union(v.literal("terms"), v.literal("privacy"), v.literal("paia")),
    title: v.string(),
    body: v.string(), // markdown, max LEGAL_BODY_MAX_LENGTH chars
    isPublished: v.boolean(),
    publishedAt: v.optional(v.number()), // first/most recent publish time
    updatedAt: v.number(),
    updatedBy: v.string(), // admin userId, or "SYSTEM" for seeded drafts
  }).index("by_slug", ["slug"]),

  // Platform Fee Configuration
  platformFees: defineTable({
    name: v.string(),
    description: v.optional(v.string()),
    feeType: v.union(v.literal("percentage"), v.literal("fixed")),
    value: v.number(),
    appliesTo: v.union(
      v.literal("buyer"),
      v.literal("seller"),
      v.literal("both")
    ),
    isActive: v.boolean(),
    visibleToBuyer: v.boolean(),
    visibleToSeller: v.boolean(),
    sortOrder: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
    deletedAt: v.optional(v.number()),
  })
    .index("by_name", ["name"])
    .index("by_active", ["isActive"])
    .index("by_appliesTo", ["appliesTo"])
    .index("by_sortOrder", ["sortOrder"]),

  // Lot Fee Ledger - records fees calculated per lot at settlement
  // Settlement ledger: exactly what was charged on a settled lot. Fee reads of
  // a settled lot use ONLY these rows (never live fee settings).
  // `source` says where a row came from: "fee_row" (an active `platformFees`
  // row; `feeId` set), "auction" (the lot's auction snapshot premium or
  // commission) or "platform" (the platform default premium read at
  // settlement, or on the seller's side the commission setting, written when
  // the seller payout is created). Auction/platform rows have no `feeId`. Rows written before
  // `source` existed have it undefined and are always fee rows.
  lotFees: defineTable({
    lotId: v.id("lots"),
    feeId: v.optional(v.id("platformFees")),
    source: v.optional(
      v.union(v.literal("auction"), v.literal("fee_row"), v.literal("platform"))
    ),
    feeName: v.string(),
    appliedTo: v.union(v.literal("buyer"), v.literal("seller")),
    feeType: v.union(v.literal("percentage"), v.literal("fixed")),
    rate: v.number(),
    salePrice: v.number(),
    calculatedAmount: v.number(),
    createdAt: v.number(),
    /** True once the row is in `adminTotals` (ADR 0051). */
    counted: v.optional(v.boolean()),
  })
    .index("by_lot", ["lotId"])
    .index("by_lot_and_appliedTo", ["lotId", "appliedTo"])
    .index("by_appliedTo", ["appliedTo"])
    .index("by_feeId", ["feeId"])
    .index("by_lot_fee_applied", ["lotId", "feeId", "appliedTo"])
    /** Accounting export: ledger rows by the date written (ADR 0046). */
    .index("by_createdAt", ["createdAt"]),

  // Totals behind the admin fee and error screens (ADR 0051). "total" rows
  // hold one fee name and side, or one report status; the "ready" row says the
  // backfill has finished. Kept apart from `counters`, which seeds wipe.
  adminTotals: defineTable({
    scope: v.union(v.literal("lotFees"), v.literal("errorReports")),
    kind: v.union(v.literal("total"), v.literal("ready")),
    key: v.string(),
    appliedTo: v.optional(v.union(v.literal("buyer"), v.literal("seller"))),
    count: v.number(),
    amountCents: v.number(),
    /** Creation time of the first fee row counted, for the breakdown order. */
    firstRowAt: v.optional(v.number()),
  }).index("by_scope_and_kind_and_key", ["scope", "kind", "key"]),

  // Error Reports Queue (captured errors sent to GitHub)
  errorReports: defineTable({
    fingerprint: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("processing"),
      v.literal("completed"),
      v.literal("failed")
    ),
    errorType: v.string(),
    errorMessage: v.string(),
    stackTrace: v.optional(v.string()),
    userId: v.optional(v.string()),
    userRole: v.optional(v.string()),
    additionalInfo: v.optional(
      v.record(v.string(), v.union(v.string(), v.number()))
    ),
    breadcrumbs: v.array(
      v.object({
        timestamp: v.number(),
        type: v.string(),
        description: v.string(),
        metadata: v.optional(
          v.record(v.string(), v.union(v.string(), v.number()))
        ),
      })
    ),
    metadata: v.object({
      url: v.string(),
      userAgent: v.string(),
      timestamp: v.number(),
    }),
    githubIssueUrl: v.optional(v.string()),
    githubIssueNumber: v.optional(v.number()),
    instanceCount: v.number(),
    lastOccurredAt: v.number(),
    createdAt: v.number(),
    errorMessageNormalized: v.optional(v.string()),
    /** True once the report is in `adminTotals` (ADR 0051). */
    counted: v.optional(v.boolean()),
  })
    .index("by_fingerprint", ["fingerprint"])
    .index("by_status", ["status"])
    .index("by_github_issue", ["githubIssueNumber"])
    .index("by_createdAt", ["createdAt"]),

  // Web push endpoints of a user's browsers/devices (one row per endpoint).
  pushSubscriptions: defineTable({
    userId: v.string(),
    endpoint: v.string(),
    p256dh: v.string(),
    auth: v.string(),
    createdAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_endpoint", ["endpoint"]),

  // The last watched-lot push per user and lot (ADR 0024). Held while the
  // 30-minute window is open: `pending` is the latest state, with its kind so
  // the flush can recheck it. A row is deleted once its window has passed.
  pushThrottle: defineTable({
    userId: v.string(),
    lotId: v.id("lots"),
    lastSentAt: v.number(),
    pending: v.optional(
      v.object({
        kind: notificationKindValidator,
        title: v.string(),
        body: v.string(),
        url: v.string(),
        tag: v.string(),
      })
    ),
  }).index("by_userId_and_lotId", ["userId", "lotId"]),

  // A user's saved browse search, matched against lots as they become public in
  // a sale (ADR 0050). Owner-only.
  savedSearches: defineTable({
    userId: v.string(),
    // The owner's `authUser._id`: a lot's seller may be recorded as either.
    authId: v.string(),
    name: v.string(),
    search: v.optional(v.string()),
    make: v.optional(v.string()),
    categoryId: v.optional(v.id("equipmentCategories")),
    minYear: v.optional(v.number()),
    maxYear: v.optional(v.number()),
    minPrice: v.optional(v.number()),
    maxPrice: v.optional(v.number()),
    maxHours: v.optional(v.number()),
    alertsEnabled: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_alertsEnabled", ["alertsEnabled"]),

  // The lots of a sale a saved search has already alerted, one row per search
  // and sale, so no lot alerts twice.
  savedSearchAlerts: defineTable({
    searchId: v.id("savedSearches"),
    auctionId: v.id("auctions"),
    lotIds: v.array(v.id("lots")),
  }).index("by_searchId_and_auctionId", ["searchId", "auctionId"]),

  // Keys for the read API (ADR 0053). Only the hash of a key is stored.
  apiKeys: defineTable({
    name: v.string(),
    keyHash: v.string(),
    // The first characters of the key, to tell keys apart.
    prefix: v.string(),
    createdBy: v.string(),
    createdAt: v.number(),
    lastUsedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
  })
    .index("by_keyHash", ["keyHash"])
    .index("by_revokedAt", ["revokedAt"]),

  webhookEndpoints: defineTable({
    url: v.string(),
    events: v.array(webhookEventTypeValidator),
    // The signing secret, encrypted with the PII key.
    secretEncrypted: v.string(),
    createdBy: v.string(),
    createdAt: v.number(),
    revokedAt: v.optional(v.number()),
  }).index("by_revokedAt", ["revokedAt"]),

  // One row per event and endpoint, kept for 30 days.
  webhookDeliveries: defineTable({
    ...webhookEventArgs,
    endpointId: v.id("webhookEndpoints"),
    eventId: v.string(),
    // The exact JSON sent on every attempt.
    body: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("delivered"),
      v.literal("failed"),
      v.literal("cancelled")
    ),
    attempts: v.number(),
    lastStatus: v.optional(v.number()),
    lastError: v.optional(v.string()),
    // When the latest attempt reported its result.
    lastAttemptAt: v.optional(v.number()),
  }).index("by_endpointId", ["endpointId"]),

  // "Remind me" requests for upcoming sales; sent once when the sale opens.
  saleReminders: defineTable({
    userId: v.string(),
    auctionId: v.id("auctions"),
    status: v.union(v.literal("pending"), v.literal("sent")),
    // Copy of the sale's startTime so the cron can find due reminders by index.
    startTime: v.number(),
    createdAt: v.number(),
    sentAt: v.optional(v.number()),
  })
    .index("by_userId_and_auctionId", ["userId", "auctionId"])
    .index("by_status_and_startTime", ["status", "startTime"])
    .index("by_auctionId_and_status", ["auctionId", "status"]),
});
