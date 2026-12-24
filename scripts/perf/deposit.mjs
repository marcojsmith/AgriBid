/** Turns the registration deposit on or off on the TEST backend: node scripts/perf/deposit.mjs on|off */
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";
import { adminKey, CONVEX_URL, HOME, USERS } from "./config.mjs";
import { assertPerfEnv } from "./guard.mjs";

assertPerfEnv(HOME);

const as = (key) => {
  const client = new ConvexHttpClient(CONVEX_URL, { logger: false });
  client.setAdminAuth(adminKey(), {
    subject: USERS[key],
    issuer: "https://neat-horse-38.clerk.accounts.dev",
  });
  return client;
};
const enabled = process.argv[2] === "on";
if (enabled)
  await as("deposit")
    .mutation(anyApi.registration.submitMyDocuments, {})
    .catch((e) => console.log("submit:", e.data ?? e.message));
// Deposits cannot be switched on until buyers have an account to pay into.
if (enabled)
  await as("admin").mutation(
    anyApi.admin.platformSettings.updateDepositBankDetails,
    {
      bank: "Test Bank",
      accountName: "AgriBid Test",
      accountNumber: "1234567890",
      branchCode: "250655",
    }
  );
await as("admin").mutation(
  anyApi.admin.platformSettings.updateRegistrationDeposit,
  { enabled, amount: 5000, refundDays: 3 }
);
console.log(
  "deposit",
  enabled ? "on" : "off",
  JSON.stringify(
    await as("deposit").query(anyApi.registration.getMyBidEligibility, {})
  )
);
