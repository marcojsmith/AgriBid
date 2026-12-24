// @vitest-environment node
import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { PHOTO_SIZE_EDGES } from "../src/lib/image-resize";
import { makePhotoSizes } from "../scripts/lib/photoSizes";

/**
 * A plain JPEG.
 *
 * @param width - Pixels
 * @param height - Pixels
 * @returns The bytes
 */
async function jpeg(width: number, height: number): Promise<Uint8Array> {
  return await sharp({
    create: { width, height, channels: 3, background: "#336699" },
  })
    .jpeg()
    .toBuffer();
}

/**
 * What a version turned out to be.
 *
 * @param bytes - The version
 * @returns Its format and size
 */
async function describeImage(bytes: Uint8Array) {
  const { format, width, height } = await sharp(bytes).metadata();
  return { format, width, height };
}

describe("makePhotoSizes", () => {
  it("makes WebP versions at the browser's longest edges", async () => {
    const sizes = await makePhotoSizes(await jpeg(1600, 800));

    for (const [name, edge] of Object.entries(PHOTO_SIZE_EDGES)) {
      expect(
        await describeImage(sizes[name as keyof typeof PHOTO_SIZE_EDGES])
      ).toEqual({ format: "webp", width: edge, height: edge / 2 });
    }
  });

  it("measures the longest edge of a portrait photo", async () => {
    const sizes = await makePhotoSizes(await jpeg(600, 1200));

    expect(await describeImage(sizes.large)).toMatchObject({
      width: 320,
      height: 640,
    });
  });

  it("never upscales", async () => {
    const sizes = await makePhotoSizes(await jpeg(200, 100));

    expect(await describeImage(sizes.thumb)).toMatchObject({ width: 160 });
    expect(await describeImage(sizes.small)).toMatchObject({ width: 200 });
    expect(await describeImage(sizes.large)).toMatchObject({ width: 200 });
  });

  it("follows the camera's orientation", async () => {
    const rotated = await sharp(await jpeg(800, 400))
      .withMetadata({ orientation: 6 })
      .toBuffer();

    const sizes = await makePhotoSizes(rotated);

    expect(await describeImage(sizes.large)).toMatchObject({
      width: 320,
      height: 640,
    });
  });

  it("puts transparency on white", async () => {
    const png = await sharp({
      create: {
        width: 10,
        height: 10,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .png()
      .toBuffer();

    const sizes = await makePhotoSizes(png);

    const pixel = await sharp(sizes.thumb).raw().toBuffer();
    expect(pixel[0]).toBeGreaterThan(250);
  });

  it("rejects a file that is not an image", async () => {
    await expect(
      makePhotoSizes(new TextEncoder().encode("not a photo"))
    ).rejects.toThrow();
  });
});
