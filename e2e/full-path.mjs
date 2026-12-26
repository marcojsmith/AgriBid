/**
 * The whole sale, in the browser: register, approve, list, publish, bid,
 * outbid, win, pay, confirm, collect. Each step goes through the screens; only
 * what an admin sets once per site (a category and bank details) is called
 * directly.
 */
import assert from "node:assert/strict";

import {
  approve,
  bid,
  COLLECTION_STREET,
  listTractor,
  pictureMaker,
  publishSale,
  rand,
  register,
  see,
  SELLER_PHONE,
  setUpSeller,
  setUpSite,
} from "./steps.mjs";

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
  let who;
  let saleUrl;
  let lotUrl;

  await step("sign in and set up the site", async () => {
    who = await setUpSite({ browser, secret, adminKey, work });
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

  await step("seller lists a tractor", async () => {
    await setUpSeller(who.seller);
    await listTractor(who.seller, picture);
  });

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
