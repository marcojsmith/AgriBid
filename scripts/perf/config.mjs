/** Shared settings for the mobile performance audit. TEST backend only. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Where the throwaway backend's key, build, sessions and results live (outside the repo). */
export const HOME =
  process.env.PERF_HOME ?? path.join(os.homedir(), "docker", "agribid-perf");
export const CONVEX_URL = "http://127.0.0.1:3240";
export const APP_URL = "https://localhost:4173";
export const DIST = path.join(HOME, "dist");
export const AUTH_DIR = path.join(HOME, "auth");
export const RESULTS = path.join(HOME, "results");

/** Clerk test users, by the state their account is in. */
export const USERS = {
  new: "user_3NtOlqjNTaJikIr0eF2Um1DdNJG",
  id: "user_3NtOrD89BPMEe0ez7W0mU8vvM3I",
  address: "user_3NtOtKYQHW1f656bSJblkWRwJYX",
  deposit: "user_3NtOvOwWPQab4IrGs1em57wIIzM",
  status: "user_3NtOxKeWA7OtsGC2iUiPlm43Ekw",
  buyer: "user_3NtOzG0ASb3ZEgPtNtP6Ikv8qxE",
  seller: "user_3NtP1HAQSSEEL1XvH83PlSqnDhf",
  admin: "user_3NtP3Kg1d1UyTptLKPYIvGtaeVx",
};

/** Reads one value from the git-ignored .env.local without printing it. */
export function envLocal(name) {
  const line = fs
    .readFileSync(".env.local", "utf8")
    .split(/\r?\n/)
    .find((l) => l.startsWith(`${name}=`));
  if (!line) throw new Error(`${name} is not in .env.local`);
  return line
    .slice(name.length + 1)
    .replace(/^["']|["']$/g, "")
    .trim();
}

export const adminKey = () =>
  fs.readFileSync(path.join(HOME, ".admin-key"), "utf8").trim();
