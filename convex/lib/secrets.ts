/**
 * Random API keys and signing secrets, and the hash keys are stored as. Call
 * {@link randomSecret} from an action: queries and mutations have seeded
 * randomness.
 */

/**
 * A new secret: the prefix, then 32 random bytes in base64url.
 *
 * @param prefix - What kind of secret it is, such as `abk_`
 * @returns The secret
 */
export function randomSecret(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const base64 = btoa(String.fromCharCode(...bytes));
  return (
    prefix + base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
  );
}

/**
 * SHA-256 in hex. Enough for a 256-bit random key, which cannot be guessed, so
 * no slow password hash is needed.
 *
 * @param text - What to hash
 * @returns The hash
 */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text)
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}
