/** Signs each Clerk test user in once and saves the browser session outside the repo. */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { APP_URL, AUTH_DIR, envLocal, USERS } from "./config.mjs";
import { serve } from "./server.mjs";

fs.mkdirSync(AUTH_DIR, { recursive: true });
const secret = envLocal("CLERK_SECRET_KEY");
if (!secret.startsWith("sk_test_"))
  throw new Error("Refusing to run: CLERK_SECRET_KEY is not a test key");
const server = await serve();
const browser = await chromium.launch({ channel: "chrome" });
async function signIn([key, userId]) {
  const res = await fetch("https://api.clerk.com/v1/sign_in_tokens", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secret}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ user_id: userId, expires_in_seconds: 300 }),
  });
  if (!res.ok) throw new Error(`${key}: Clerk answered ${res.status}`);
  const { token } = await res.json();
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${APP_URL}/faq`);
  await page.waitForFunction(() => window.Clerk?.loaded, null, {
    timeout: 30000,
  });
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
  await page.waitForTimeout(1500);
  await context.storageState({ path: path.join(AUTH_DIR, `${key}.json`) });
  await context.close();
  return key;
}
const results = await Promise.allSettled(Object.entries(USERS).map(signIn));
for (const r of results)
  console.log(
    r.status === "fulfilled"
      ? `ok ${r.value}`
      : `FAILED ${r.reason.message.split("\n")[0]}`
  );
await browser.close();
server.close();
