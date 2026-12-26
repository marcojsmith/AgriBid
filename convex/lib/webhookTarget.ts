/**
 * Where a webhook may be sent. Only public addresses: the backend runs on a
 * home network, so anything else would let a webhook reach machines behind it.
 * Pure, so the mutation that saves a URL and the sender share one rule.
 */

/** Longest webhook URL accepted. */
export const MAX_WEBHOOK_URL_LENGTH = 1000;

/** IPv4 ranges that are not the public internet, as `[first address, bits]`. */
const BLOCKED_IPV4: readonly (readonly [string, number])[] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10], // carrier-grade NAT, also Tailscale
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3], // multicast, reserved and broadcast
];

/** Names that only resolve inside a network. */
const PRIVATE_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".lan",
  ".home.arpa",
];

/**
 * A dotted-quad address as a number.
 *
 * @param text - The address
 * @returns The 32-bit value, or null when it is not a plain dotted quad
 */
function ipv4Value(text: string): number | null {
  const parts = text.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    // No leading zeros: some resolvers read those as octal.
    if (!/^(0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255) return null;
    value = value * 256 + Number(part);
  }
  return value;
}

/**
 * Whether an IPv4 address is on the public internet.
 *
 * @param value - The address as a number
 * @returns False for every blocked range
 */
function isPublicIpv4(value: number): boolean {
  return !BLOCKED_IPV4.some(([first, bits]) => {
    const size = 2 ** (32 - bits);
    const start = ipv4Value(first) ?? 0;
    return value >= start && value < start + size;
  });
}

/**
 * The first two 16-bit groups of an IPv6 address.
 *
 * @param text - The address, without brackets
 * @returns The two groups, or null when it is not plain hexadecimal IPv6
 */
function ipv6Prefix(text: string): [number, number] | null {
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const groupsOf = (half: string) => (half === "" ? [] : half.split(":"));
  const head = groupsOf(halves[0]);
  const tail = halves.length === 2 ? groupsOf(halves[1]) : undefined;
  const given = [...head, ...(tail ?? [])];
  if (!given.every((group) => /^[0-9a-f]{1,4}$/i.test(group))) return null;
  const missing = 8 - given.length;
  if (tail === undefined ? missing !== 0 : missing < 1) return null;
  const groups = [
    ...head,
    ...Array.from({ length: missing }, () => "0"),
    ...(tail ?? []),
  ];
  const [first, second] = groups.map((group) => Number.parseInt(group, 16));
  return [first, second];
}

/**
 * Whether an IP address is on the public internet. Anything that cannot be
 * read is not. IPv6 is allowed only from global unicast (`2000::/3`), less the
 * ranges that are reserved or carry an IPv4 address inside them, so mapped,
 * NAT64 and dotted forms are all refused.
 *
 * @param address - An IPv4 or IPv6 address, without brackets
 * @returns True for a public address
 */
export function isPublicIp(address: string): boolean {
  if (!address.includes(":")) {
    const value = ipv4Value(address);
    return value !== null && isPublicIpv4(value);
  }
  const prefix = ipv6Prefix(address);
  if (!prefix) return false;
  const [first, second] = prefix;
  if (first < 0x2000 || first > 0x3fff) return false;
  if (first === 0x2001 && (second < 0x200 || second === 0xdb8)) return false;
  if (first === 0x2002) return false;
  return !(first === 0x3fff && second < 0x1000);
}

/**
 * Why a webhook URL is refused, judged from the text alone. A host name that
 * passes is checked again, by the addresses it resolves to, on every send.
 *
 * @param raw - The URL
 * @returns The reason, or null when it is acceptable
 */
export function webhookUrlProblem(raw: string): string | null {
  if (raw.length > MAX_WEBHOOK_URL_LENGTH) return "The URL is too long.";
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "The URL is not valid.";
  }
  if (url.protocol !== "https:") return "The URL must use https.";
  if (url.username || url.password) {
    return "The URL must not contain a user name or password.";
  }
  if (url.hash) return "The URL must not contain a #fragment.";
  // Empty is the default port, 443.
  if (url.port !== "" && url.port !== "443") {
    return "The URL must use port 443.";
  }

  const host = url.hostname.toLowerCase().replace(/\.+$/, "");
  const notPublic = "The URL must point to a public internet host.";
  if (host.startsWith("[")) {
    return isPublicIp(host.slice(1, -1)) ? null : notPublic;
  }
  // A name ending in a number is an IP address in some spelling.
  const lastLabel = host.slice(host.lastIndexOf(".") + 1);
  if (/^(\d+|0x[0-9a-f]*)$/.test(lastLabel)) {
    return isPublicIp(host) ? null : notPublic;
  }
  if (
    !host.includes(".") ||
    PRIVATE_SUFFIXES.some((suffix) => host.endsWith(suffix))
  ) {
    return notPublic;
  }
  return null;
}
