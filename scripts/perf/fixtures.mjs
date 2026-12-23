/**
 * Puts the audit's test users into the states the screens need.
 * Usage: node scripts/perf/fixtures.mjs <unzipped-backup-dir>
 * Rewrites tables on the TEST backend (127.0.0.1:3240) only.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";
import { adminKey, CONVEX_URL, HOME, USERS } from "./config.mjs";
import { assertPerfEnv } from "./guard.mjs";

assertPerfEnv(HOME);

const backup = process.argv[2];
const work = path.join(HOME, "fixtures");
fs.mkdirSync(work, { recursive: true });
const read = (t) =>
  fs
    .readFileSync(path.join(backup, t, "documents.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
function load(table, rows) {
  const file = path.join(work, `${table}.jsonl`);
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  execFileSync(
    "bunx",
    [
      "convex",
      "import",
      "--env-file",
      path.join(HOME, "convex.env"),
      "--table",
      table,
      "--replace",
      "-y",
      file,
    ],
    {
      stdio: ["ignore", "ignore", "inherit"],
      shell: process.platform === "win32",
    }
  );
  console.log(`${table}: ${rows.length} rows`);
}

const now = Date.now();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const LIVE = "j976jc9qc8c1ff2yx4mvv77sdn8jvavv";
const JULY = "j97e86a0m685kq8bekmsg29c3h8jtmzx";

const lots = read("lots");
const live = lots.filter((l) => l.auctionId === LIVE);
const july = lots.filter((l) => l.auctionId === JULY);
const [review, sold, ...rest] = july;
const own = (lot, extra) =>
  Object.assign(lot, { sellerId: USERS.seller }, extra);
own(review, {
  status: "under_consideration",
  considerationDeadline: now + 6 * DAY,
  winnerId: USERS.buyer,
});
own(sold, { status: "sold", settledAt: now - DAY, winnerId: USERS.buyer });
rest.slice(0, 6).forEach((l) => own(l, {}));
rest.slice(6, 10).forEach((l) => {
  own(l, { status: "pending_review", submittedAt: now - 2 * HOUR });
  delete l.auctionId;
  delete l.lotNumber;
  delete l.winnerId;
});

const bids = read("bids");
const bid = (lot, amount) =>
  bids.push({
    lotId: lot._id,
    bidderId: USERS.buyer,
    amount,
    timestamp: now - 3 * HOUR,
    status: "valid",
    ...(lot.saleAssignedAt && { saleAssignedAt: lot.saleAssignedAt }),
  });
bid(review, review.currentPrice);
bid(sold, sold.currentPrice);
live.slice(0, 6).forEach((l) => {
  l.currentPrice += l.minIncrement;
  l.winnerId = USERS.buyer;
  bid(l, l.currentPrice);
});

const premium = Math.round(sold.currentPrice * 0.12);
const vat = Math.round(premium * 0.15);
const total = sold.currentPrice + premium + vat;
const profile = (key, role, isVerified) => ({
  userId: USERS[key],
  name: `Perf ${key}`,
  email: `perf-${key}+clerk_test@example.com`,
  role,
  isVerified,
  ...(isVerified && { kycStatus: "verified" }),
  createdAt: now - 30 * DAY,
  updatedAt: now,
});
const photo = live[0].images.front;
const doc = (key, kind) => ({
  userId: USERS[key],
  kind,
  storageId: photo,
  fileName: `${kind}.jpg`,
  fileSize: 200000,
  contentType: "image/jpeg",
  status: "pending",
  uploadedAt: now,
});
const id = ["id_front", "id_back"];

load("lots", lots);
load("bids", bids);
load("watchlist", [
  ...read("watchlist"),
  ...live.slice(6, 14).map((l) => ({ userId: USERS.buyer, lotId: l._id })),
]);
load("lotPayments", [
  {
    lotId: sold._id,
    buyerId: USERS.buyer,
    sellerId: USERS.seller,
    reference: "PERF-0001",
    bid: sold.currentPrice,
    premium,
    vat,
    total,
    depositCredit: 0,
    amountDue: total,
    status: "awaiting",
    payBy: now + 3 * DAY,
    createdAt: now - DAY,
    updatedAt: now - DAY,
  },
]);
load("profiles", [
  ...read("profiles"),
  ...["new", "id", "address", "deposit", "status"].map((k) =>
    profile(k, "buyer", false)
  ),
  profile("buyer", "buyer", true),
  profile("seller", "seller", true),
  profile("admin", "admin", true),
]);
load("registrationDocuments", [
  ...id.map((k) => doc("address", k)),
  ...["deposit", "status"].flatMap((u) =>
    [...id, "proof_of_address"].map((k) => doc(u, k))
  ),
]);

/** Calls a public function as one of the test users. */
function as(key) {
  const client = new ConvexHttpClient(CONVEX_URL, { logger: false });
  client.setAdminAuth(adminKey(), {
    subject: USERS[key],
    issuer: "https://neat-horse-38.clerk.accounts.dev",
    name: `Perf ${key}`,
    email: `perf-${key}+clerk_test@example.com`,
  });
  return client;
}
const details = {
  idType: "sa_id",
  fullName: "Perf Tester",
  phoneNumber: "+27825550147",
  idNumber: "8001015009087",
  streetAddress: "1 Test Street",
  town: "Pretoria",
  postalCode: "0001",
};
for (const key of ["id", "address", "deposit", "status"])
  await as(key).mutation(anyApi.registration.saveMyDetails, details);
await as("status").mutation(anyApi.registration.submitMyDocuments, {});
const ticket = await as("buyer")
  .mutation(anyApi.support.createTicket, {
    message: "When can I collect the tractor I won?",
    topic: "bidding",
  })
  .catch((e) => (console.error("ticket:", e.message), null));

const ids = {
  sale: LIVE,
  lot: live[7]._id,
  bidLot: live[20]._id,
  review: review._id,
  sold: sold._id,
  ticket: ticket?.ticketId,
  seller: "we-buy-tractors",
};
fs.writeFileSync(path.join(HOME, "ids.json"), JSON.stringify(ids, null, 2));
console.log(ids);
for (const key of Object.keys(USERS))
  console.log(
    key,
    JSON.stringify(
      await as(key).query(anyApi.registration.getMyBidEligibility, {})
    )
  );
