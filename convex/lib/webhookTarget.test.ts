import { describe, expect, it } from "vitest";

import { isPublicIp, webhookUrlProblem } from "./webhookTarget";

describe("isPublicIp", () => {
  it.each(["8.8.8.8", "93.184.216.34", "2606:4700:4700::1111"])(
    "allows %s",
    (address) => {
      expect(isPublicIp(address)).toBe(true);
    }
  );

  it.each([
    "0.0.0.0",
    "10.0.0.1",
    "100.64.0.1",
    "100.127.255.254",
    "127.0.0.1",
    "127.255.255.255",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.0.0.8",
    "192.0.2.1",
    "192.88.99.1",
    "192.168.1.1",
    "198.18.0.1",
    "198.51.100.7",
    "203.0.113.9",
    "224.0.0.1",
    "240.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:8.8.8.8",
    "64:ff9b::7f00:1",
    "fc00::1",
    "fd7a:115c:a1e0::1",
    "fe80::1",
    "fe80::1%eth0",
    "ff02::1",
    "2001::1",
    "2001:db8::1",
    "2002:7f00:1::",
    "3fff::1",
    "not-an-address",
    "1.2.3",
    "1.2.3.999",
    "01.2.3.4",
    "1:2:3",
    "1::2::3",
    "2606:4700::g",
    "",
  ])("refuses %s", (address) => {
    expect(isPublicIp(address)).toBe(false);
  });
});

describe("webhookUrlProblem", () => {
  it.each([
    "https://hooks.example.com/agribid",
    "https://hooks.example.com:443/a?token=1",
    "https://93.184.216.34/hook",
    "https://[2606:4700:4700::1111]/hook",
  ])("accepts %s", (url) => {
    expect(webhookUrlProblem(url)).toBeNull();
  });

  it.each([
    "",
    "not a url",
    "http://hooks.example.com/",
    "ftp://hooks.example.com/",
    "https://user:pass@hooks.example.com/",
    "https://hooks.example.com:8443/",
    "https://hooks.example.com:80/",
    "https://93.184.216.34:22/",
    "https://hooks.example.com/#part",
    "https://localhost/",
    "https://LOCALHOST./",
    "https://api.localhost/",
    "https://printer.local/",
    "https://db.internal/",
    "https://nas.lan/",
    "https://router.home.arpa/",
    "https://intranet/",
    "https://127.0.0.1/",
    "https://127.1/",
    "https://2130706433/",
    "https://0x7f.0.0.1/",
    "https://192.168.0.10/",
    "https://169.254.169.254/latest",
    "https://[::1]/",
    "https://[fd00::1]/",
    `https://hooks.example.com/${"a".repeat(2000)}`,
  ])("refuses %s", (url) => {
    expect(webhookUrlProblem(url)).toEqual(expect.any(String));
  });
});
