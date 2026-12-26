/** Most bids the lot page lists; the rest are summarised as a count. */
export const LOT_BID_HISTORY_LIMIT = 20;

/**
 * Pagination and results limit constants.
 */

// Default number of items to fetch per pagination page.
export const PAGINATION_DEFAULT_LIMIT = 20;

// Hard cap for results in computation queries (e.g. makes, active auctions count).
// This prevents silent truncation while allowing reasonable data volume for analytics.
export const MAX_RESULTS_CAP = 1000;

// Most index rows one browse page reads before it is returned short.
export const BROWSE_MAX_ROWS_READ = 1000;

// Default limit for specific lists like equipment metadata.
export const EQUIPMENT_METADATA_LIMIT = 50;

// Default limit for bidding history.
export const BID_HISTORY_LIMIT = 50;

// Bids the lot page lists before "Show all"; only these are sent until then.
export const LOT_BID_PREVIEW_LIMIT = 3;

/**
 * Time constants in milliseconds.
 */
export const MS_PER_SECOND = 1000;
export const MS_PER_MINUTE = 60 * MS_PER_SECOND;
export const MS_PER_HOUR = 60 * MS_PER_MINUTE;
export const MS_PER_DAY = 24 * MS_PER_HOUR;

/**
 * Performance / demo-mode defaults.
 *
 * Runtime-adjustable by admins via the settings table (see
 * convex/admin/settings.ts); these are the fallbacks used when a setting row
 * is absent.
 */
// Whether demo mode is enabled when no admin has configured it.
export const DEMO_MODE_ENABLED_DEFAULT = false;

// VAT rate (percent) applied in fee estimates when no admin has set one.
// South African standard rate. Keep in sync with `src/lib/vat.ts`.
export const DEFAULT_VAT_RATE_PCT = 15;

/**
 * Platform settings defaults (see convex/admin/platformSettings.ts). Each is the
 * fallback used when no admin has stored a value.
 */
// Buyer's premium as a PERCENT (0-100). Lots snapshot it as a fraction (0.12).
export const DEFAULT_BUYER_PREMIUM_PCT = 12;
export const DEFAULT_DEPOSIT_ENABLED = true;
// Registration deposit in rand (integer 0-1,000,000).
export const DEFAULT_DEPOSIT_AMOUNT = 5000;
export const MAX_DEPOSIT_AMOUNT = 1_000_000;
// Days to refund a deposit (integer 1-30).
export const DEFAULT_DEPOSIT_REFUND_DAYS = 3;
export const MAX_DEPOSIT_REFUND_DAYS = 30;
// Seller commission percent shown to sellers; payouts use it for lots with no
// sale snapshot or seller fee rows.
export const DEFAULT_SELLER_COMMISSION_PCT = 8;
// Days until a seller is paid out (integer 1-60).
export const DEFAULT_SELLER_PAYOUT_DAYS = 7;
export const MAX_SELLER_PAYOUT_DAYS = 60;
export const DEFAULT_PUSH_REMINDERS_ENABLED = false;
/** Watched-lot alerts (outbid, closing in 1 hour) are opt-in for admins. */
export const DEFAULT_WATCH_ALERTS_ENABLED = false;

/** Whether public seller pages list sold lots until an admin says otherwise. */
export const DEFAULT_SELLER_PAGE_SOLD_LOTS = true;
// Maximum number of additional images allowed for a lot.
export const MAX_ADDITIONAL_IMAGES = 6;
// Minimum photos required per lot (integer 1-MAX_MIN_PHOTOS_PER_LOT).
export const DEFAULT_MIN_PHOTOS_PER_LOT = 8;
// The eight required shots (`REQUIRED_PHOTO_ANGLES` in lib/lotSpecs; a test
// keeps them equal). The Sell wizard has one slot per required shot, so a
// higher minimum could never be met and would block every listing.
export const MAX_MIN_PHOTOS_PER_LOT = 8;
// Business days the Sell wizard promises for lot approval (integer 1-30).
export const DEFAULT_LOT_APPROVAL_BUSINESS_DAYS = 2;
export const MAX_LOT_APPROVAL_BUSINESS_DAYS = 30;
/** One-off proclaimed public holidays an admin can list for deadlines. */
export const MAX_PROCLAIMED_HOLIDAYS = 50;
export const MAX_FINANCE_CONTACT_FIELD_LENGTH = 100;

/**
 * Lot engagement (convex/engagement.ts).
 */
// A viewer counts once per lot within this window.
export const LOT_VIEW_DEDUPE_MS = 30 * MS_PER_MINUTE;
// Max counted views per viewer per hour.
export const LOT_VIEW_RATE_LIMIT_PER_HOUR = 60;
export const LOT_VIEW_RATE_LIMIT_WINDOW_MS = MS_PER_HOUR;
// lotViewers rows older than this are purged.
export const LOT_VIEWER_RETENTION_MS = MS_PER_DAY;
// Rows deleted per purge run.
export const LOT_VIEWER_PURGE_BATCH = 500;
// Counted anonymous (signed-out) views per lot per hour.
export const LOT_ANON_VIEW_CAP_PER_HOUR = 20;
// Watchlist / lotViewers rows deleted per call when removing a lot's data.
export const LOT_DATA_DELETE_BATCH = 500;
// Lots considered per auction when scoring most-engaged lots.
export const ENGAGEMENT_CANDIDATE_CAP = 100;
// Live auctions rescored per `refreshEngagementScores` run (soonest-ending first).
export const ENGAGEMENT_REFRESH_AUCTION_CAP = 5;
/** Engagement score rows scanned per refresh run when sweeping stale ones. */
export const ENGAGEMENT_SWEEP_SCAN = 500;
// Score weights: score = bids * 3 + watchers * 2 + log2(1 + views).
export const ENGAGEMENT_BID_WEIGHT = 3;
export const ENGAGEMENT_WATCHER_WEIGHT = 2;
export const ENGAGEMENT_MAX_LIMIT = 3;
export const ENGAGEMENT_DEFAULT_LIMIT = 1;

// Largest accepted cold start video file (bytes).
export const COLD_START_VIDEO_MAX_BYTES = 50 * 1024 * 1024;

/**
 * The largest lot photo or sale banner accepted. The app resizes photos before
 * upload, so only an original the browser couldn't resize comes near this.
 */
export const MAX_LOT_IMAGE_BYTES = 20 * 1024 * 1024;

/** The largest condition report PDF accepted. */
export const MAX_CONDITION_REPORT_BYTES = 20 * 1024 * 1024;

/**
 * Longest cold start video. Checked in the browser only: stored file metadata
 * has no duration, so the server caps the size instead.
 */
export const COLD_START_VIDEO_MAX_SECONDS = 30;

// Default presence heartbeat interval in ms. Must stay in sync with the
// client-side fallback in src/components/PresenceListener.tsx.
export const PRESENCE_HEARTBEAT_INTERVAL_MS_DEFAULT = 60 * MS_PER_SECOND;

// Allowed bounds for the presence heartbeat interval setting (15s - 5min).
export const PRESENCE_HEARTBEAT_INTERVAL_MS_MIN = 15 * MS_PER_SECOND;
export const PRESENCE_HEARTBEAT_INTERVAL_MS_MAX = 5 * MS_PER_MINUTE;

/**
 * Auction lifecycle and validation constants.
 */
export const AUCTION_MIN_DURATION_DAYS = 1;
export const AUCTION_MAX_DURATION_DAYS = 365;
export const AUCTION_DEFAULT_DURATION_DAYS = 7;

// Threshold for switching between small and large bid increments.
export const PRICE_THRESHOLD_FOR_INCREMENT = 10000;
export const SMALL_INCREMENT_AMOUNT = 100;
export const LARGE_INCREMENT_AMOUNT = 500;

// Number of flags required to automatically hide an auction for review.
export const AUCTION_FLAG_AUTO_HIDE_THRESHOLD = 3;

// Maximum number of auctions that can be updated in a single bulk operation.
export const MAX_BULK_UPDATE_SIZE = 50;

/**
 * startTime validation bounds for auction scheduling.
 * Sellers have stricter limits than admins.
 */
export const STARTTIME_MAX_PAST_MS = MS_PER_MINUTE;
export const STARTTIME_MAX_FUTURE_MS = 365 * MS_PER_DAY;
export const STARTTIME_ADMIN_MAX_PAST_MS = 365 * MS_PER_DAY;
export const STARTTIME_ADMIN_MAX_FUTURE_MS = 10 * 365 * MS_PER_DAY;

// Duration before auction end that triggers a soft close (extension).
export const SOFT_CLOSE_THRESHOLD_MS = 2 * MS_PER_MINUTE;

/**
 * Retention and cleanup constants.
 */
// Number of days to keep abandoned drafts before cleanup.
export const DRAFT_RETENTION_DAYS = 30;
export const DRAFT_RETENTION_MS = DRAFT_RETENTION_DAYS * MS_PER_DAY;

// Old drafts deleted per cleanup run, all in one transaction, which may read at
// most 4096 index ranges (each new id looked up or deleted is one). A full
// draft has 42 files (10 photos, 30 small versions, report, video) at 3 each
// (registry row, its delete, the file's delete), plus 8 for its watch data and
// the lot: 134. 20 drafts is about 2,700. Going over rolls back the whole run,
// which would then fail on the same drafts every day.
export const CLEANUP_BATCH_SIZE = 20;

// Batch size for settlement cron to process expired lots per run.
export const SETTLEMENT_BATCH_SIZE = 50;

// The most lots one settlement run attempts. Above the batch size so lots that
// fail cannot use up the batch; bounded so one run stays within the
// transaction limits.
export const SETTLEMENT_MAX_ATTEMPTS = 75;

/** Places an automatic bid after its manual bid in timestamp order. */
export const AUTO_BID_TIMESTAMP_OFFSET = 1;

// How long the seller has to accept the top bid of a lot that closed with bids
// but below its reserve ("Under consideration"): 48 hours.
export const CONSIDERATION_WINDOW_MS = 48 * 60 * 60 * 1000;

// Business days a buyer has to pay by EFT after a lot is sold, counted on the
// South African business-day calendar (ADR 0020). The buyer copy in `src/` is
// worded from this same constant, so the deadline and the words cannot drift.
export const PAY_BY_BUSINESS_DAYS = 2;

// Days after payment is confirmed that the buyer has to collect the lot.
export const COLLECT_WITHIN_DAYS = 7;

// How far ahead, in South African calendar days from today, an admin may move
// a late buyer's pay-by date.
export const PAY_BY_EXTENSION_MAX_DAYS = 60;

// The longest reason an admin may give for moving a pay-by date (audit only).
export const MAX_PAY_BY_EXTENSION_REASON_LENGTH = 500;

// Business days within which we confirm a payment or a registration deposit a
// buyer says they made (owner, 2026-12-23). Both sentences below are built from
// it, so they cannot drift apart.
export const CONFIRMATION_BUSINESS_DAYS = 1;

/**
 * The promise made to a buyer who is waiting for us to confirm money.
 *
 * @param what - What is being confirmed
 * @returns The sentence
 */
function confirmationWaitText(what: "payments" | "deposits"): string {
  const days = CONFIRMATION_BUSINESS_DAYS === 1 ? "day" : "days";
  return `We confirm ${what} within ${String(CONFIRMATION_BUSINESS_DAYS)} business ${days} and notify you.`;
}

/** Said wherever a buyer waits for a payment to be confirmed. */
export const PAYMENT_CONFIRMATION_WAIT_TEXT = confirmationWaitText("payments");
/** Said wherever a buyer waits for a deposit to be confirmed. */
export const DEPOSIT_CONFIRMATION_WAIT_TEXT = confirmationWaitText("deposits");

// Safety cap for admin-only moderation/management views that would otherwise
// `.collect()` an entire status bucket unbounded.
export const ADMIN_COLLECTION_CAP = 500;

// Safety cap per status bucket ("published"/"closed") when building the
// public auction-event feed, before merging and sorting.
export const PUBLISHED_AUCTIONS_STATUS_CAP = 50;

// Maximum lots read per public status (assigned/sold/unsold) when summarising
// one auction event for the public event cards. Beyond this the summary's
// lot count is a lower bound and `lotCountCapped` is true.
export const AUCTION_SUMMARY_LOT_CAP = 20;

// Largest page the public event feed serves, bounding per-call lot reads
// (page size x 3 statuses x AUCTION_SUMMARY_LOT_CAP+1).
export const PUBLISHED_AUCTIONS_MAX_PAGE_SIZE = 12;

// Number of lead photos returned per auction event summary.
export const AUCTION_SUMMARY_IMAGE_COUNT = 3;

// Most rows `deleteUpload` reads from each table that has no index on file
// ids. A table with more means the file is kept for the orphan sweep, except
// lots and profiles when the file has an upload record.
export const DELETE_UPLOAD_SCAN_CAP = 1000;

// Maximum files taken per orphaned-upload sweep run, both from the newest
// `_storage` files and from the candidate list.
export const STORAGE_SWEEP_BATCH_SIZE = 500;

// Age a storage file must reach before the orphaned-upload sweep may delete
// it, so uploads whose referencing document is written moments later are
// never treated as orphans.
export const STORAGE_SWEEP_MIN_AGE_MS = MS_PER_DAY;

// Moving creation-time window examined by the daily storage sweep. The
// seven-day overlap is longer than the cron interval, giving transiently
// skipped candidates several opportunities to be examined without letting
// ancient referenced files occupy every batch forever.
export const STORAGE_SWEEP_LOOKBACK_MS = 7 * MS_PER_DAY;

// Minimum time a file must sit on the sweep's candidate list before a later
// scan may delete it. Under the 24 h cron interval so the next run qualifies.
export const STORAGE_SWEEP_MIN_CANDIDATE_GAP_MS = 20 * 60 * 60 * 1000;

// How long after upload a registered file that nothing refers to is kept, e.g.
// one picked on a form that was never saved.
export const UPLOAD_EXPIRY_MS = 7 * MS_PER_DAY;

// Registry rows each of the sweep's two `uploads` walks reads per run.
export const STORAGE_SWEEP_UPLOAD_BATCH_SIZE = 200;

// Batch size for scanning reference tables during the orphaned-upload sweep.
// This bounds the number of documents read from each table per sweep run.
export const STORAGE_SWEEP_REFERENCE_BATCH_SIZE = 500;

// Safety valve on the reference scan: the maximum number of pages read from
// any one table. Exceeding it aborts the sweep with nothing deleted (a scan
// that cannot finish must never lead to deletions).
export const STORAGE_SWEEP_MAX_REFERENCE_PAGES = 400;

/**
 * Support ticket constants.
 */
export const SUPPORT_TICKET_MAX_SUBJECT_LENGTH = 100;
export const SUPPORT_TICKET_MAX_MESSAGE_LENGTH = 2000;

/**
 * Input length caps for free-text fields.
 */
export const MAX_MESSAGE_LENGTH = 2000;
export const MAX_REVIEW_COMMENT_LENGTH = 2000;
export const MAX_AUCTION_TITLE_LENGTH = 150;
export const MAX_AUCTION_DESCRIPTION_LENGTH = 5000;
export const MAX_FLAG_DETAILS_LENGTH = 1000;
export const MAX_PROFILE_BIO_LENGTH = 1000;
export const MAX_PROFILE_FIELD_LENGTH = 200;
/** Longest accepted collection address (a seller's pick-up point). */
export const MAX_COLLECTION_ADDRESS_LENGTH = 300;
/** Longest admin reason for not approving a lot (shown to the seller). */
export const MAX_REJECTION_REASON_LENGTH = 500;
/** Longest bank transfer reference an admin records when paying a seller. */
export const MAX_PAYOUT_REFERENCE_LENGTH = 60;

/**
 * `markPayoutPaid`'s refusal when the payout is already paid. Mark paid reads
 * it as "another admin got there first" and closes with one notice.
 */
export const PAYOUT_ALREADY_PAID_MESSAGE =
  "This payout is already marked paid.";
/** Longest accepted country-of-issue text on a passport registration. */
export const MAX_COUNTRY_OF_ISSUE_LENGTH = 56;
export const MAX_ERROR_REPORT_FIELD_LENGTH = 5000;

/**
 * Upper bound on bid amounts (R10 billion).
 * Prevents overflow in fee calculations and counters.
 */
export const MAX_BID_AMOUNT = 10_000_000_000;

/**
 * Rate limiting constants for lot/draft creation.
 */
export const LOT_CREATION_COOLDOWN_MS = 5_000;
export const MAX_DRAFTS_PER_USER = 20;

/**
 * Rate limiting constants for review submission.
 */
export const REVIEW_RATE_LIMIT_WINDOW_MS = MS_PER_MINUTE;
export const MAX_REVIEWS_PER_WINDOW = 10;

/**
 * Rate limiting constants for support ticket submission.
 */
export const SUPPORT_RATE_LIMIT_WINDOW_MS = MS_PER_HOUR;
export const MAX_SUPPORT_TICKETS_PER_WINDOW = 5;

/**
 * Rate limiting constants for profile reports.
 */
export const PROFILE_REPORT_RATE_LIMIT_WINDOW_MS = MS_PER_DAY;
export const MAX_PROFILE_REPORTS_PER_WINDOW = 10;

/**
 * Rate limiting constants for KYC submission.
 */
export const KYC_RATE_LIMIT_WINDOW_MS = MS_PER_DAY;
export const MAX_KYC_SUBMISSIONS_PER_WINDOW = 3;

// Home lot grid and filter chips (`getHomeLots`, `getHomeFacets`).
// Sales read per call; more ids in the args are rejected.
export const HOME_LOTS_MAX_AUCTIONS = 4;

// `assigned` lots read per sale (the facet counts and the grid are computed
// over these; a larger sale is flagged `capped`). Both queries re-run when a
// read lot changes, so this stays small: at most MAX_AUCTIONS x (cap + 1) docs.
export const HOME_LOTS_READ_PER_AUCTION = 100;

// Largest grid served (each returned lot costs an image resolve and two
// counter reads).
export const HOME_LOTS_MAX_LIMIT = 24;

// Grid size when the caller gives none.
export const HOME_LOTS_DEFAULT_LIMIT = 6;

// Auction event page (`getEventLots`, `getEventFacets`).
// Buyer-visible lots read of one sale, over all four public statuses together;
// a larger sale is flagged `capped`. At most cap + 1 lot docs per call. The
// bound keeps a full page inside Convex's 4 096 index ranges per query (each
// card costs up to two counter reads and three storage URLs, so about 2 500).
// Admin assignment stops at MAX_SALE_LOTS; only imported sales are larger.
export const EVENT_LOTS_MAX_PER_SALE = 500;

// Largest page served ("Show 24 more" grows the limit). Equal to the read cap
// so "Show more" can reach every lot that was read.
export const EVENT_LOTS_MAX_LIMIT = EVENT_LOTS_MAX_PER_SALE;

// Page size when the caller gives none.
export const EVENT_LOTS_DEFAULT_LIMIT = 24;

// "More in this sale" on the lot page (`getMoreInSale`): the cards returned (the
// page drops the lot it shows), and the most lots read to find them.
export const MORE_IN_SALE_LIMIT = 5;
export const MORE_IN_SALE_SCAN_LIMIT = 500;

// Longest search text accepted by `getEventLots`.
export const EVENT_LOTS_MAX_SEARCH_LENGTH = 60;

/**
 * Transport quote requests (public form, guests allowed — see convex/transport.ts).
 */
// Rate-limit window for transport quote requests.
export const TRANSPORT_QUOTE_RATE_LIMIT_WINDOW_MS = MS_PER_HOUR;
// Max requests per phone number within the window.
export const MAX_TRANSPORT_QUOTES_PER_PHONE = 3;
// Max requests per signed-in user within the window.
export const MAX_TRANSPORT_QUOTES_PER_USER = 5;
// Max requests across everyone within the window.
export const MAX_TRANSPORT_QUOTES_GLOBAL = 100;
// Field length caps.
export const TRANSPORT_QUOTE_MAX_NAME_LENGTH = 80;
export const TRANSPORT_QUOTE_MAX_TOWN_LENGTH = 80;
export const TRANSPORT_QUOTE_MAX_PICKUP_LENGTH = 120;
export const TRANSPORT_QUOTE_MAX_NOTES_LENGTH = 500;

/** Sale-open reminders sent per cron run; a full batch reschedules the cron. */
export const SALE_REMINDER_BATCH = 100;
/** A sale that opened longer ago than this no longer sends its reminders. */
export const SALE_REMINDER_STALE_MS = 6 * 3_600_000;
/** A lot closing within this long from now gets its "closing soon" alert. */
export const CLOSING_SOON_WINDOW_MS = 60 * 60_000;
/** Watcher notifications sent per closing-soon cron run; more reschedules it. */
export const CLOSING_SOON_MAX_NOTIFICATIONS = 200;

/** Largest registration document upload (10 MB). */
export const MAX_REG_DOC_BYTES = 10_485_760;

/** Prefix of every buyer's unique EFT deposit reference (e.g. AB-7K3F2). */
export const REG_REFERENCE_PREFIX = "AB-";

/** Upper bound for checking and editing a complete sale in one transaction. */
export const MAX_SALE_LOTS = 100;

/** Saved searches one user may keep (ADR 0050). */
export const MAX_SAVED_SEARCHES = 20;
/** Longest name of a saved search. */
export const SAVED_SEARCH_MAX_NAME_LENGTH = 60;
/** Longest search term or make a saved search keeps. */
export const SAVED_SEARCH_MAX_TERM_LENGTH = 100;
/** Saved searches one alert batch queues a check for. */
export const SAVED_SEARCH_ALERT_BATCH = 50;
/** Alert rows one batch of a deleted saved search removes. */
export const SAVED_SEARCH_DELETE_BATCH = 100;

/**
 * `settings` key holding when `profiles.registrationClearedAt` became complete
 * (epoch ms), written by `migrations:backfillRegistrationCleared`.
 */
export const REGISTRATION_TRACKING_SINCE_KEY = "registration_tracking_since";

/** `code` of the ConvexError a per-user write limit throws (lib/rateLimit). */
export const RATE_LIMITED_CODE = "RATE_LIMITED";

/**
 * Sent when a stored file can't be claimed or read. The Sell wizard matches it
 * to upload the file afresh.
 */
export const UPLOAD_CANT_BE_USED =
  "This upload can't be used. Upload the file again.";
