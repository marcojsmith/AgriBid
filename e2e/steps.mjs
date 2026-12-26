/** What both browser runs do through the screens. */
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";

import { CONVEX_URL } from "./guard.mjs";
import { CAST, findUser, signIn } from "./people.mjs";
import { seedFirstAdmin } from "./stack.mjs";

export const COLLECTION_STREET = "Plot 7 Test Farm Road";
export const SELLER_PHONE = "825550111";
export const HOUR = 3_600_000;

/** `datetime-local` value in South African time, which the sale form expects. */
const sast = (ms) => new Date(ms + 2 * HOUR).toISOString().slice(0, 16);
/** Text that may hold the non-breaking spaces prices are written with. */
export const rand = (n) =>
  new RegExp(`R\\s?${String(n).replace(/\B(?=(\d{3})+$)/g, "\\s?")}`);

export const see = (locator) => locator.first().waitFor({ state: "visible" });

/**
 * Makes a small labelled picture to upload as a photo or document.
 *
 * @param {import("playwright-core").Browser} browser - The browser
 * @returns {Promise<(name: string) => Promise<object>>} Makes a file by name
 */
export async function pictureMaker(browser) {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  return async (name) => {
    await page.setContent(
      `<body style="margin:0;height:100vh;display:grid;place-items:center;font:48px sans-serif;background:#dcd3b8">${name}</body>`
    );
    return {
      name: `${name}.png`,
      mimeType: "image/png",
      buffer: await page.screenshot(),
    };
  };
}

/** Registers one person for bidding, up to "documents sent". */
export async function register({ page }, picture, person) {
  await page.goto("/register");
  await page.getByRole("link", { name: "Start" }).click();
  await page.locator("#reg-full-name").fill(person.name);
  await page.locator("#reg-phone").fill(person.phone);
  await page.locator("#reg-id-number").fill("8001015009087");
  await page.locator("#reg-street").fill("1 Test Street");
  await page.locator("#reg-town").fill("Pretoria");
  await page.locator("#reg-postal").fill("0001");
  await page.getByRole("button", { name: "Next: upload ID" }).click();

  const upload = async (slot) => {
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: `Choose file, ${slot}` }).click();
    await (await chooser).setFiles(await picture(`${person.name} ${slot}`));
    await see(page.getByRole("button", { name: `Replace ${slot}` }));
  };
  await upload("ID front");
  await upload("ID back");
  await page.getByRole("button", { name: "Next: proof of address" }).click();
  await upload("Proof of address");
  await page.getByRole("button", { name: "Send documents" }).click();
  await see(page.getByRole("heading", { name: "Your registration" }));
}

/** The admin approves every document of one registration. */
export async function approve({ page }, email) {
  await page.goto("/admin/users");
  const row = page.getByRole("row").filter({ hasText: email });
  await row.getByRole("button", { name: "Review KYC" }).click();
  const dialog = page.getByRole("dialog");
  const labels = ["ID front", "ID back", "Proof of address"];
  for (const [done, label] of labels.entries()) {
    await dialog.getByRole("button", { name: `Approve ${label}` }).click();
    // Dated only once the server has the decision.
    await dialog
      .getByText(/^Approved on/)
      .nth(done)
      .waitFor();
  }
  await page.reload();
  await see(row.getByText("Verified", { exact: true }));
}

/** The seller sets their seller details, once, before the first lot. */
export async function setUpSeller({ page }) {
  await page.goto("/account/seller");
  await page.getByRole("radio", { name: /private/i }).click();
  await page.locator("#seller-location").fill("Pretoria");
  await page.getByRole("button", { name: "Save" }).click();
  await see(page.getByText("Seller details saved."));
}

/**
 * The seller lists a John Deere tractor, opening at R 100 000.
 *
 * @param {{page: import("playwright-core").Page}} seller - The seller
 * @param {(name: string) => Promise<object>} picture - Makes a file by name
 * @param {{model?: string, reserve?: number}} [lot] - No reserve unless given
 */
export async function listTractor(
  { page },
  picture,
  { model = "6120M", reserve } = {}
) {
  await page.goto("/sell");
  const adds = page.locator('input[type="file"][aria-label^="Add "]');
  await adds.first().waitFor({ state: "attached" });
  const next = page.getByRole("button", { name: "Next: The machine" });
  // Fill the required shots (listed first) until the wizard lets us on.
  while (await next.isDisabled()) {
    const input = adds.filter({ hasNot: page.locator("video") }).first();
    const label = await input.getAttribute("aria-label");
    await input.setInputFiles(await picture(label));
    await page
      .locator(`input[type="file"][aria-label="${label}"]`)
      .waitFor({ state: "detached" });
    await see(page.getByText(/Draft saved/));
  }
  await next.click();

  await page.locator("#machine-type").selectOption({ label: "Tractors" });
  await page.locator("#machine-make").fill("John Deere");
  await page.locator("#machine-model").fill(model);
  await page.locator("#machine-year").fill("2018");
  await page.locator("#machine-hours").fill("3200");
  // A seller's later lot offers the address of the first one.
  const saved = page.getByRole("radio", {
    name: new RegExp(COLLECTION_STREET),
  });
  const street = page.locator("#address-line");
  await saved.or(street).first().waitFor();
  if (await saved.count()) {
    // The radio is visually hidden behind its drawn circle.
    await saved.press("Space");
  } else {
    await page.locator("#address-line").fill(COLLECTION_STREET);
    await page.locator("#address-town").fill("Bethlehem");
    await page.locator("#address-postal").fill("9700");
    await page
      .locator("#address-province")
      .selectOption({ label: "Free State" });
  }
  await page.getByRole("button", { name: "Next: Condition and price" }).click();

  await page.locator("#price-opening").fill("100000");
  if (reserve === undefined) {
    await page.getByRole("radio", { name: /no reserve/i }).click();
  } else {
    await page.getByRole("radio", { name: /set a reserve/i }).click();
    await page.locator("#price-reserve").fill(String(reserve));
  }
  await page.getByRole("button", { name: "Next: Review" }).click();
  await page.getByRole("button", { name: "Send for approval" }).click();
  await page.waitForURL("**/dashboard/listings");
}

/**
 * The admin makes a sale, approves the lot into it and publishes.
 *
 * @param {{page: import("playwright-core").Page}} admin - The admin
 * @param {{title?: string, model?: string, closesAt?: number}} [sale] - The sale
 * opened five minutes ago and closes in six hours unless told otherwise
 * @returns {Promise<string>} The sale's admin page
 */
export async function publishSale(
  { page },
  {
    title = "End to end sale",
    model = "6120M",
    closesAt = Date.now() + 6 * HOUR,
  } = {}
) {
  await page.goto("/admin/auctions/new");
  await page.locator("#sale-title").fill(title);
  await page.locator("#sale-location").fill("Bethlehem");
  await page.locator("#sale-opens").fill(sast(Date.now() - 5 * 60_000));
  await page.locator("#sale-closes").fill(sast(closesAt));
  await page.getByRole("button", { name: /create draft|save draft/i }).click();
  await page.waitForURL(/\/admin\/auctions\/(?!new)[a-z0-9]+$/);
  const saleUrl = page.url();

  await page.goto("/admin/lots");
  await page.getByRole("link", { name: `Review John Deere ${model}` }).click();
  await page
    .getByRole("button", { name: /^Approve/ })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  const select = dialog.locator("#draft-sale");
  const option = select.locator("option", { hasText: title });
  await option.waitFor({ state: "attached" });
  await select.selectOption(await option.getAttribute("value"));
  await dialog.getByRole("button", { name: "Approve lot" }).click();
  await dialog.waitFor({ state: "hidden" });

  await page.goto(saleUrl);
  await page.getByRole("button", { name: "Publish sale" }).click();
  await see(page.getByRole("button", { name: "Close sale" }));
  return saleUrl;
}

/** Places a bid from the lot page and waits until it is the leading one. */
export async function bid({ page }, lotUrl, amount) {
  await page.goto(lotUrl);
  await page.locator("#lot-bid-amount").fill(String(amount));
  await page
    .getByRole("button", { name: /^(Bid R|Raise my bid)/ })
    .first()
    .click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("button", { name: /^Confirm bid/ }).click();
  // The sheet closes once the backend has the bid; a bidder who already led
  // reads "You're leading" before that.
  await sheet.waitFor({ state: "hidden" });
  await see(page.getByText("You're leading"));
}

/**
 * Makes the first admin, signs the cast in and sets what an admin sets once per
 * site: the deposit switched off (as in production), a category and bank
 * details.
 *
 * @param {{browser: import("playwright-core").Browser, secret: string, adminKey: string, work: string}} run - Run context
 * @returns {Promise<Record<string, Awaited<ReturnType<typeof signIn>>>>} The cast
 */
export async function setUpSite({ browser, secret, adminKey, work }) {
  const who = {};
  seedFirstAdmin({ adminKey, work, ...(await findUser(secret, "admin")) });
  for (const role of Object.keys(CAST))
    who[role] = await signIn(browser, secret, role);
  const client = clientFor(adminKey, who.admin.userId);
  // Off, as on the live site; the deposit has no part in this path.
  await client.mutation(
    anyApi.admin.platformSettings.updateRegistrationDeposit,
    { enabled: false, amount: 1000, refundDays: 7 }
  );
  await client.mutation(anyApi.admin.categories.addCategory, {
    name: "Tractors",
  });
  await client.mutation(
    anyApi.admin.platformSettings.updateDepositBankDetails,
    {
      bank: "Test Bank",
      accountName: "E2E Test",
      accountNumber: "123456789",
      branchCode: "250655",
    }
  );
  return who;
}

/**
 * A backend client that acts as one user, for calls made past the screens.
 *
 * @param {string} adminKey - Admin key of the throwaway backend
 * @param {string} userId - Who to act as
 * @returns {ConvexHttpClient} The client
 */
export function clientFor(adminKey, userId) {
  const client = new ConvexHttpClient(CONVEX_URL, { logger: false });
  client.setAdminAuth(adminKey, {
    subject: userId,
    issuer: "https://e2e.invalid",
  });
  return client;
}
