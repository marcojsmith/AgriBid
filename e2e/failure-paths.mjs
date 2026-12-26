/**
 * The bids that must not happen, and the sale that must not be made: a bidder
 * who is not verified, a suspended account, a bid after the close and a reserve
 * that is not met. Each checks what the person sees, then calls the backend as
 * that person, past the screens, and reads back what it recorded.
 */
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { anyApi } from "convex/server";

import {
  approve,
  bid,
  clientFor,
  listTractor,
  pictureMaker,
  publishSale,
  register,
  see,
  setUpSeller,
  setUpSite,
} from "./steps.mjs";

const OPENING = 100_000;
const RESERVE = 150_000;
const PAGE = { paginationOpts: { numItems: 100, cursor: null } };

/** The lot page's bidding (or result) section shows this text. */
const told = ({ page }, text) => see(page.getByText(text));

/** No way to bid is on the page. */
async function noBidField({ page }) {
  assert.equal(await page.locator("#lot-bid-amount").count(), 0);
}

/**
 * Runs the failure paths, on a backend of their own.
 *
 * @param {object} options - Run context, as for `fullPath`
 */
export async function failurePaths({ browser, secret, adminKey, work, step }) {
  const picture = await pictureMaker(browser);
  let who;
  let admin;
  let saleUrl;
  let lotUrl;

  const lotId = (url) => url.split("/").pop();
  /** What the backend holds for a lot. */
  const lotNow = async (url) => {
    const [lot, bids] = await Promise.all([
      admin.query(anyApi.auctions.queries.browse.getLotById, {
        lotId: lotId(url),
      }),
      admin.query(anyApi.auctions.queries.bids.getLotBids, {
        lotId: lotId(url),
        ...PAGE,
      }),
    ]);
    return {
      status: lot.status,
      price: lot.currentPrice,
      bids: bids.totalCount,
    };
  };
  /**
   * The backend refuses this person's otherwise valid bid with `message`, and
   * records nothing.
   */
  const refused = async (person, url, amount, message) => {
    const before = await lotNow(url);
    await assert.rejects(
      clientFor(adminKey, person.userId).mutation(
        anyApi.auctions.mutations.bidding.placeBid,
        { lotId: lotId(url), amount }
      ),
      (error) => {
        assert.equal(error.data, message);
        return true;
      }
    );
    assert.deepEqual(await lotNow(url), before);
  };
  const payments = async () =>
    (await admin.query(anyApi.admin.lotPayments.listLotPayments, PAGE)).page;
  const audited = async (action, targetId) => {
    const logs = await admin.query(anyApi.admin.getAuditLogs, PAGE);
    assert.ok(
      logs.page.some((l) => l.action === action && l.targetId === targetId),
      `no ${action} audit entry`
    );
  };
  /** Opens a lot from its sale, and returns the lot's path. */
  const openLot = async ({ page }, sale, model) => {
    await page.goto(sale.replace("/admin/auctions/", "/auctions/"));
    await page
      .getByRole("link", { name: new RegExp(model) })
      .first()
      .click();
    await page.waitForURL("**/auction/*");
    return new URL(page.url()).pathname;
  };

  await step("set up a sale with a reserve on its lot", async () => {
    who = await setUpSite({ browser, secret, adminKey, work });
    admin = clientFor(adminKey, who.admin.userId);
    for (const [role, name, phone] of [
      ["seller", "Sam Seller", "825550111"],
      ["buyer", "Bea Buyer", "825550122"],
    ]) {
      await register(who[role], picture, { name, phone });
      await approve(who.admin, who[role].email);
    }
    await setUpSeller(who.seller);
    await listTractor(who.seller, picture, { reserve: RESERVE });
    saleUrl = await publishSale(who.admin);
    lotUrl = await openLot(who.buyer, saleUrl, "6120M");
  });

  await step("unverified: not registered cannot bid", async () => {
    await who.rival.page.goto(lotUrl);
    await told(who.rival, /^Finish registration to bid\. Step/);
    await noBidField(who.rival);
    await refused(who.rival, lotUrl, OPENING, "Finish registration to bid.");
  });

  await step("unverified: documents under review cannot bid", async () => {
    await register(who.rival, picture, {
      name: "Riv Rival",
      phone: "825550133",
    });
    await who.rival.page.goto(lotUrl);
    await told(who.rival, "Documents under review. You can bid once approved.");
    await noBidField(who.rival);
    await refused(
      who.rival,
      lotUrl,
      OPENING,
      "Your documents are under review. You can bid once they're approved."
    );
    assert.deepEqual(await lotNow(lotUrl), {
      status: "assigned",
      price: OPENING,
      bids: 0,
    });
  });

  await step("once approved, the same bid is taken", async () => {
    await approve(who.admin, who.rival.email);
    await bid(who.rival, lotUrl, OPENING);
    assert.equal((await lotNow(lotUrl)).bids, 1);
  });

  const suspension = async (action, button, done) => {
    const { page } = who.admin;
    await page.goto("/admin/users");
    await page
      .getByRole("row")
      .filter({ hasText: who.rival.email })
      .getByRole("button", { name: action, exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Reason").fill("End to end test");
    await dialog.getByRole("button", { name: button }).click();
    await see(page.getByText(done));
  };

  await step("suspended: the account cannot bid", async () => {
    await suspension("Suspend", "Suspend account", "Account suspended");
    await audited("SUSPEND_USER", who.rival.userId);
    // The page the bidder already has open changes by itself.
    await told(who.rival, "Your account is suspended. You can't bid.");
    await noBidField(who.rival);
    await refused(
      who.rival,
      lotUrl,
      110_000,
      "Your account is suspended. You can't bid. Contact us through Help."
    );
  });

  await step("suspended: restored, the same bid is taken", async () => {
    await suspension("Restore", "Restore account", "Account restored");
    await audited("RESTORE_USER", who.rival.userId);
    await bid(who.rival, lotUrl, 110_000);
    assert.equal((await lotNow(lotUrl)).bids, 2);
  });

  await step("reserve not met: the lot is not sold", async () => {
    await bid(who.buyer, lotUrl, 120_000);
    await told(who.buyer, "Reserve not met");
    const seen = await clientFor(adminKey, who.buyer.userId).query(
      anyApi.auctions.queries.browse.getLotById,
      { lotId: lotId(lotUrl) }
    );
    assert.equal(seen.reservePrice, undefined, "the reserve stays private");

    const { page } = who.admin;
    await page.goto(saleUrl);
    await page.getByRole("button", { name: "Close sale" }).click();
    await page
      .getByRole("dialog")
      .or(page.getByRole("alertdialog"))
      .getByRole("button", { name: "Close sale" })
      .click();

    await told(who.buyer, /^Your bid is with the seller\./);
    await noBidField(who.buyer);
    assert.equal(await who.buyer.page.getByText("You won this lot").count(), 0);
    assert.deepEqual(await lotNow(lotUrl), {
      status: "under_consideration",
      price: 120_000,
      bids: 3,
    });
    assert.deepEqual(await payments(), []);
  });

  await step("after the close: a settled lot takes no bid", () =>
    refused(
      who.rival,
      lotUrl,
      130_000,
      "This lot is no longer open for bidding"
    )
  );

  await step("reserve not met: the seller declines", async () => {
    const { page } = who.seller;
    await page.goto(lotUrl);
    await told(who.seller, "This closed below your reserve.");
    await page.getByRole("button", { name: "Decline", exact: true }).click();
    await page.getByRole("button", { name: "Yes, decline" }).click();
    await page.getByRole("alertdialog").waitFor({ state: "hidden" });
    assert.equal((await lotNow(lotUrl)).status, "unsold");
    await audited("CONSIDERATION_DECLINED", lotId(lotUrl));
    assert.deepEqual(await payments(), []);
  });

  // Automatic settlement is off, as on the live site, so a lot past its close
  // is still `assigned` in a published sale: only the clock stops a bid.
  await step(
    "after the close: a lot not yet settled takes no bid",
    async () => {
      await listTractor(who.seller, picture, { model: "6130M" });
      // The form takes whole minutes; this is 75 to 135 seconds away.
      const closesAt = Math.ceil((Date.now() + 75_000) / 60_000) * 60_000;
      const sale = await publishSale(who.admin, {
        title: "Short sale",
        model: "6130M",
        closesAt,
      });
      const url = await openLot(who.buyer, sale, "6130M");
      await see(who.buyer.page.locator("#lot-bid-amount"));
      await who.buyer.page
        .getByText("Bidding closed. Result coming.")
        .waitFor({ timeout: 180_000 });
      await noBidField(who.buyer);
      assert.ok(Date.now() >= closesAt, "the sale has closed");
      // The container's clock can run behind this one, so wait well past the
      // close before the backend is asked to judge it.
      await delay(Math.max(0, closesAt + 5_000 - Date.now()));
      await refused(who.buyer, url, OPENING, "Auction ended");
      assert.deepEqual(await lotNow(url), {
        status: "assigned",
        price: OPENING,
        bids: 0,
      });
    }
  );
}
