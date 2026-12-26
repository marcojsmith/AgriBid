/**
 * The whole sale, in the browser: register, approve, list, publish, bid,
 * outbid, win, pay, confirm, collect. Each step goes through the screens; only
 * what an admin sets once per site (a category and bank details) is called
 * directly.
 */
import assert from "node:assert/strict";
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";

import { CONVEX_URL } from "./guard.mjs";
import { CAST, findUser, signIn } from "./people.mjs";
import { seedFirstAdmin } from "./stack.mjs";

const COLLECTION_STREET = "Plot 7 Test Farm Road";
const SELLER_PHONE = "825550111";
const HOUR = 3_600_000;

/** `datetime-local` value in South African time, which the sale form expects. */
const sast = (ms) => new Date(ms + 2 * HOUR).toISOString().slice(0, 16);
/** Text that may hold the non-breaking spaces prices are written with. */
const rand = (n) =>
  new RegExp(`R\\s?${String(n).replace(/\B(?=(\d{3})+$)/g, "\\s?")}`);

const see = (locator) => locator.first().waitFor({ state: "visible" });

/**
 * Makes a small labelled picture to upload as a photo or document.
 *
 * @param {import("playwright-core").Browser} browser - The browser
 * @returns {Promise<(name: string) => Promise<object>>} Makes a file by name
 */
async function pictureMaker(browser) {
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
async function register({ page }, picture, person) {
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
async function approve({ page }, email) {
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

/** The seller sets their seller details, then lists a tractor. */
async function listTractor({ page }, picture) {
  await page.goto("/account/seller");
  await page.getByRole("radio", { name: /private/i }).click();
  await page.locator("#seller-location").fill("Pretoria");
  await page.getByRole("button", { name: "Save" }).click();
  await see(page.getByText("Seller details saved."));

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
  await page.locator("#machine-model").fill("6120M");
  await page.locator("#machine-year").fill("2018");
  await page.locator("#machine-hours").fill("3200");
  await page.locator("#address-line").fill(COLLECTION_STREET);
  await page.locator("#address-town").fill("Bethlehem");
  await page.locator("#address-postal").fill("9700");
  await page.locator("#address-province").selectOption({ label: "Free State" });
  await page.getByRole("button", { name: "Next: Condition and price" }).click();

  await page.locator("#price-opening").fill("100000");
  await page.getByRole("radio", { name: /no reserve/i }).click();
  await page.getByRole("button", { name: "Next: Review" }).click();
  await page.getByRole("button", { name: "Send for approval" }).click();
  await page.waitForURL("**/dashboard/listings");
}

/** The admin makes a sale, approves the lot into it and publishes. */
async function publishSale({ page }) {
  await page.goto("/admin/auctions/new");
  await page.locator("#sale-title").fill("End to end sale");
  await page.locator("#sale-location").fill("Bethlehem");
  await page.locator("#sale-opens").fill(sast(Date.now() - 5 * 60_000));
  await page.locator("#sale-closes").fill(sast(Date.now() + 6 * HOUR));
  await page.getByRole("button", { name: /create draft|save draft/i }).click();
  await page.waitForURL(/\/admin\/auctions\/(?!new)[a-z0-9]+$/);
  const saleUrl = page.url();

  await page.goto("/admin/lots");
  await page.getByRole("link", { name: "Review John Deere 6120M" }).click();
  await page
    .getByRole("button", { name: /^Approve/ })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  const select = dialog.locator("#draft-sale");
  const option = select.locator("option", { hasText: "End to end sale" });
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
async function bid({ page }, lotUrl, amount) {
  await page.goto(lotUrl);
  await page.locator("#lot-bid-amount").fill(String(amount));
  await page
    .getByRole("button", { name: /^(Bid R|Raise my bid)/ })
    .first()
    .click();
  await page.getByRole("button", { name: /^Confirm bid/ }).click();
  await see(page.getByText("You're leading"));
}

/**
 * Runs the path.
 *
 * @param {object} options - Run context
 * @param {import("playwright-core").Browser} options.browser - The browser
 * @param {string} options.secret - Clerk development secret key
 * @param {string} options.adminKey - Admin key of the throwaway backend
 * @param {string} options.work - Scratch folder
 * @param {(name: string, fn: () => Promise<void>) => Promise<void>} options.step
 * Runs and reports one step
 */
export async function fullPath({ browser, secret, adminKey, work, step }) {
  const picture = await pictureMaker(browser);
  const who = {};
  let saleUrl;
  let lotUrl;

  await step("sign in and set up the site", async () => {
    seedFirstAdmin({ adminKey, work, ...(await findUser(secret, "admin")) });
    for (const role of Object.keys(CAST))
      who[role] = await signIn(browser, secret, role);
    const client = new ConvexHttpClient(CONVEX_URL, { logger: false });
    client.setAdminAuth(adminKey, {
      subject: who.admin.userId,
      issuer: "https://e2e.invalid",
    });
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
  });

  await step("register seller, buyer and rival", async () => {
    await register(who.seller, picture, {
      name: "Sam Seller",
      phone: SELLER_PHONE,
    });
    await register(who.buyer, picture, {
      name: "Bea Buyer",
      phone: "825550122",
    });
    await register(who.rival, picture, {
      name: "Riv Rival",
      phone: "825550133",
    });
  });

  await step("admin approves the registrations", async () => {
    for (const role of ["seller", "buyer", "rival"])
      await approve(who.admin, who[role].email);
  });

  await step("seller lists a tractor", () => listTractor(who.seller, picture));

  await step("admin approves the lot and publishes the sale", async () => {
    saleUrl = await publishSale(who.admin);
    const { page } = who.buyer;
    await page.goto(saleUrl.replace("/admin/auctions/", "/auctions/"));
    await page.getByRole("link", { name: /6120M/ }).first().click();
    await page.waitForURL("**/auction/*");
    lotUrl = new URL(page.url()).pathname;
  });

  await step("buyer bids", () => bid(who.buyer, lotUrl, 100000));

  await step("rival outbids, buyer is told", async () => {
    await bid(who.rival, lotUrl, 110000);
    await see(who.buyer.page.getByText("You've been outbid"));
  });

  await step("buyer bids again and wins at sale close", async () => {
    await bid(who.buyer, lotUrl, 120000);
    await see(who.rival.page.getByText("You've been outbid"));
    const { page } = who.admin;
    await page.goto(saleUrl);
    await page.getByRole("button", { name: "Close sale" }).click();
    await page
      .getByRole("dialog")
      .or(page.getByRole("alertdialog"))
      .getByRole("button", { name: "Close sale" })
      .click();
    await see(who.buyer.page.getByText("You won this lot"));
  });

  const won = who.buyer.page;
  let amountDue;
  await step("buyer pays by EFT", async () => {
    await won.goto("/dashboard/bids?tab=won");
    await won.getByRole("button", { name: /^Pay/ }).first().click();
    const sheet = won.getByRole("dialog");
    await see(sheet.getByText("123456789"));
    // The bid plus premium and VAT, as the sheet's title says it.
    const title = await sheet
      .getByRole("heading", { name: /^Pay R/ })
      .innerText();
    amountDue = Number(title.replace(/\D/g, ""));
    assert.ok(amountDue > 120000, "premium and VAT are added to the bid");
    await sheet.getByRole("button", { name: "I've paid" }).click();
    await sheet.waitFor({ state: "hidden" });
    // Collection details stay private until an admin confirms.
    assert.equal(await won.getByText(COLLECTION_STREET).count(), 0);
  });

  await step("admin confirms the payment", async () => {
    const { page } = who.admin;
    await page.goto("/admin/payments");
    await see(page.getByRole("link", { name: /John Deere 6120M/ }));
    await see(page.getByText(rand(amountDue)));
    await page.getByRole("button", { name: "Confirm payment" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Confirm received" })
      .click();
    await see(page.getByText("Payment confirmed"));
  });

  await step("buyer gets the collection details", async () => {
    await won.goto("/dashboard/bids?tab=won");
    await see(won.getByText(COLLECTION_STREET));
    await see(won.locator(`a[href*="${SELLER_PHONE}"]`));
  });
}
