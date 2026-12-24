/** Every screen in src/App.tsx (redirects and the dev-only design page left out). */
import fs from "node:fs";
import path from "node:path";
import { HOME } from "./config.mjs";

const ids = JSON.parse(fs.readFileSync(path.join(HOME, "ids.json"), "utf8"));
const s = (group, name, url, user, extra) => ({
  group,
  name,
  url,
  user,
  ...extra,
});
const admin = (name, slug) => s("Admin", name, `/admin${slug}`, "admin");

export const SCREENS = [
  s("Public", "Home", "/"),
  s("Public", "Sign in", "/login"),
  s("Public", "Create account", "/sign-up"),
  s("Public", "Lot page", `/auction/${ids.lot}`),
  s("Public", "Seller page", `/sellers/${ids.seller}`),
  s("Public", "FAQ", "/faq"),
  s("Public", "Terms", "/terms"),
  s("Public", "Privacy", "/privacy"),
  s("Public", "PAIA", "/paia"),
  s("Public", "Sales list", "/auctions"),
  s("Public", "Sale page", `/auctions/${ids.sale}`),
  s("Public", "Support", "/support"),
  s("Public", "Not found", "/no-such-page"),
  s("Buyer and seller", "Sell", "/sell", "seller"),
  s("Buyer and seller", "My bids", "/dashboard/bids", "buyer"),
  s("Buyer and seller", "My listings", "/dashboard/listings", "seller"),
  s(
    "Buyer and seller",
    "Review top bid",
    `/dashboard/listings/${ids.review}/review`,
    "seller"
  ),
  s(
    "Buyer and seller",
    "Sale details",
    `/dashboard/listings/${ids.sold}/sale`,
    "seller"
  ),
  s("Buyer and seller", "My tickets", "/support/tickets", "buyer"),
  s("Buyer and seller", "Ticket", `/support/tickets/${ids.ticket}`, "buyer"),
  s("Buyer and seller", "Notifications", "/notifications", "buyer"),
  s("Buyer and seller", "Account", "/account", "buyer"),
  s("Buyer and seller", "Seller details", "/account/seller", "seller"),
  s("Buyer and seller", "Account deposit", "/account/deposit", "buyer", {
    deposit: true,
  }),
  s(
    "Buyer and seller",
    "Notification settings",
    "/account/notifications",
    "buyer"
  ),
  s("Registration", "Register start", "/register", "new"),
  s("Registration", "Details step", "/register/details", "new"),
  s("Registration", "ID step", "/register/id", "id"),
  s("Registration", "Address step", "/register/address", "address"),
  s("Registration", "Deposit step", "/register/deposit", "deposit", {
    deposit: true,
  }),
  s("Registration", "Status", "/register/status", "status"),
  admin("Today", ""),
  admin("Lots", "/lots"),
  admin("Finance", "/finance"),
  admin("Moderation", "/moderation"),
  admin("Marketplace", "/marketplace"),
  admin("Auctions", "/auctions"),
  admin("Auction detail", `/auctions/${ids.sale}`),
  admin("Users", "/users"),
  admin("Announcements", "/announcements"),
  admin("Support", "/support"),
  admin("Audit log", "/audit"),
  admin("Equipment catalogue", "/equipment-catalog"),
  admin("Settings", "/settings"),
  admin("Error reports", "/error-reports"),
  admin("Error reporting", "/error-reporting"),
  admin("SEO", "/seo"),
  admin("Business info", "/business-info"),
  admin("FAQ editor", "/faq"),
  admin("Legal editor", "/legal"),
  admin("Fees", "/fees"),
  admin("Performance", "/performance"),
  admin("Deposits", "/deposits"),
  admin("Payments", "/payments"),
  admin("Seller bios", "/seller-bios"),
];
