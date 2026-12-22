// @vitest-environment node
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GET } from "../og";
import { loadShare, type LoadedShare } from "./loadShare";

vi.mock(import("./loadShare"), async (importOriginal) => ({
  ...(await importOriginal()),
  loadShare: vi.fn(),
}));

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

const imageUrl = "https://images.example.test/tractor.jpg";
const startTime = Date.UTC(2026, 11, 18);
const closeTime = Date.UTC(2026, 11, 20);
const shareId = "k57" + "a".repeat(21);
const examples: LoadedShare[] = [
  {
    kind: "home",
    data: {
      title: "Year End Auction",
      phase: "live",
      startTime,
      effectiveEndTime: closeTime,
      lotCount: 3,
      imageUrl,
    },
  },
  {
    kind: "lot",
    data: {
      id: shareId,
      make: "New Holland",
      model: "T6070",
      title: "New Holland T6070",
      lotNumber: 1,
      status: "sold",
      startingPrice: 400_000,
      currentPrice: 428_000,
      bidCount: 2,
      place: "Malmesbury, Western Cape",
      closeTime,
      imageUrl,
    },
  },
  {
    kind: "sale",
    data: {
      id: shareId,
      title: "Year End Auction",
      status: "closed",
      startTime,
      effectiveEndTime: closeTime,
      lotCount: 3,
      imageUrls: [imageUrl, imageUrl, imageUrl],
    },
  },
];

/**
 * Checks the image contract without depending on exact JPEG bytes.
 * @param response - The rendered share image response
 */
async function expectShareImage(response: Response): Promise<void> {
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("image/jpeg");
  const bytes = Buffer.from(await response.arrayBuffer());
  const { format, width, height } = await sharp(bytes).metadata();
  expect({ format, width, height }).toEqual({
    format: "jpeg",
    width: 1200,
    height: 630,
  });
}

describe("GET /api/og", () => {
  it.each(examples)("renders a JPEG for a $kind card", async (loaded) => {
    const photo = await sharp({
      create: { width: 80, height: 60, channels: 3, background: "#6b8857" },
    })
      .jpeg()
      .toBuffer();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response(new Uint8Array(photo))))
    );
    vi.mocked(loadShare).mockResolvedValue(loaded);

    const request = new Request(
      `https://agribid.test/api/og?kind=${loaded.kind}&id=${shareId}&v=revision`
    );
    const response = await GET(request);
    expect(response.headers.get("cache-control")).toContain("immutable");
    await expectShareImage(response);
  });

  it("renders a short-lived fallback when share data is unavailable", async () => {
    vi.mocked(loadShare).mockRejectedValue(new Error("Unavailable"));

    const response = await GET(
      new Request("https://agribid.test/api/og?kind=lot&v=revision")
    );
    expect(response.headers.get("cache-control")).toBe("public, s-maxage=300");
    await expectShareImage(response);
  });
});
