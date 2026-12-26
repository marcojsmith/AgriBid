/**
 * The cast, and how they sign in. They are existing test users of the Clerk
 * development instance; the harness only signs them in (one-time tickets) and
 * never creates, changes or deletes a Clerk user.
 */
import { APP_URL } from "./guard.mjs";

const email = (name) => `perf-${name}+clerk_test@example.com`;

/** Role in the sale, and the Clerk test user who plays it. */
export const CAST = {
  admin: email("admin"),
  seller: email("seller"),
  buyer: email("buyer"),
  rival: email("new"),
};

/**
 * Calls Clerk's backend API with the development secret key.
 *
 * @param {string} secret - `sk_test_` key
 * @param {string} route - Path after `/v1/`
 * @param {object} [body] - JSON body; sends a POST
 * @returns {Promise<any>} The response body
 */
async function clerk(secret, route, body) {
  const res = await fetch(`https://api.clerk.com/v1/${route}`, {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/json",
    },
    ...(body && { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(`Clerk answered ${res.status}`);
  return res.json();
}

/**
 * Finds the Clerk user who plays a role.
 *
 * @param {string} secret - `sk_test_` key
 * @param {string} role - A key of `CAST`
 * @returns {Promise<{userId: string, email: string}>}
 */
export async function findUser(secret, role) {
  const email = CAST[role];
  const users = await clerk(
    secret,
    `users?email_address=${encodeURIComponent(email)}`
  );
  if (users.length !== 1)
    throw new Error(`The Clerk test user for "${role}" is missing`);
  return { userId: users[0].id, email };
}

/**
 * Opens a signed-in browser context for one of the cast.
 *
 * @param {import("playwright-core").Browser} browser - The browser
 * @param {string} secret - `sk_test_` key
 * @param {string} role - A key of `CAST`
 * @returns {Promise<{page: import("playwright-core").Page, userId: string, email: string}>}
 */
export async function signIn(browser, secret, role) {
  const { userId, email } = await findUser(secret, role);
  const { token } = await clerk(secret, "sign_in_tokens", {
    user_id: userId,
    expires_in_seconds: 300,
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    baseURL: APP_URL,
  });
  const page = await context.newPage();
  await page.goto("/faq");
  await page.waitForFunction(() => window.Clerk?.loaded);
  await page.evaluate(async (ticket) => {
    const attempt = await window.Clerk.client.signIn.create({
      strategy: "ticket",
      ticket,
    });
    if (attempt.status !== "complete")
      throw new Error(`sign-in is ${attempt.status}`);
    await window.Clerk.setActive({ session: attempt.createdSessionId });
  }, token);
  await page.waitForFunction((id) => window.Clerk.user?.id === id, userId);
  return { page, userId, email };
}
