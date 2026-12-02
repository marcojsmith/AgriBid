/**
 * One-off generator for the app icon set in `public/`: a cream tractor on
 * brand green, full bleed. The tractor is `scripts/assets/tractor-mark.svg`,
 * traced from a Codex-generated concept, so every output is a crisp vector
 * render. Browser favicons use a tight crop so the tractor stays readable at
 * 16 px; the app icons pad it to stay inside the maskable safe zone.
 *
 * Run: `bun scripts/generate-icons.ts`. The outputs are committed.
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import sharp from "sharp";

const GREEN = "#2D533B";
const CREAM = "#FBFAF8";
const CANVAS = 512;
/** Mark width as a share of the canvas for browser tab favicons. */
const FAVICON_SCALE = 0.9;
/** Mark width for app icons; keeps the mark inside the 80% maskable circle. */
const APP_ICON_SCALE = 0.62;
const root = path.resolve(import.meta.dirname, "..");

/**
 * Reads the traced mark's view box and path data.
 *
 * @returns The mark's width, height and path `d` attribute
 */
async function readMark(): Promise<{ w: number; h: number; d: string }> {
  const svg = await readFile(
    path.join(root, "scripts/assets/tractor-mark.svg"),
    "utf8"
  );
  const box = /viewBox="0 0 (\d+) (\d+)"/.exec(svg);
  const d = / d="([^"]+)"/.exec(svg);
  if (!box || !d) throw new Error("tractor-mark.svg: missing viewBox or path");
  return { w: Number(box[1]), h: Number(box[2]), d: d[1] };
}

/**
 * Draws the icon as an SVG string on a 512 px canvas.
 *
 * @param scale - Mark width as a share of the canvas
 * @returns The SVG markup
 */
async function iconSvg(scale: number): Promise<string> {
  const mark = await readMark();
  const k = (CANVAS * scale) / mark.w;
  const x = (CANVAS - mark.w * k) / 2;
  const y = (CANVAS - mark.h * k) / 2;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${String(CANVAS)} ${String(CANVAS)}">`,
    `<rect width="${String(CANVAS)}" height="${String(CANVAS)}" fill="${GREEN}"/>`,
    `<path fill="${CREAM}" fill-rule="evenodd" transform="translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${k.toFixed(5)})" d="${mark.d}"/>`,
    `</svg>\n`,
  ].join("");
}

/**
 * Writes a PNG of the icon at one size.
 *
 * @param file - Output file name inside `public/`
 * @param size - Edge length in px
 * @param scale - Mark width as a share of the canvas
 */
async function writePng(
  file: string,
  size: number,
  scale: number
): Promise<void> {
  const png = await sharp(Buffer.from(await iconSvg(scale)), { density: 300 })
    .resize(size, size)
    .png()
    .toBuffer();
  await writeFile(path.join(root, "public", file), png);
}

await writeFile(
  path.join(root, "public/favicon.svg"),
  await iconSvg(FAVICON_SCALE)
);
await writePng("favicon-32.png", 32, FAVICON_SCALE);
await writePng("favicon-16.png", 16, FAVICON_SCALE);
await writePng("apple-touch-icon.png", 180, APP_ICON_SCALE);
await writePng("icon-192.png", 192, APP_ICON_SCALE);
await writePng("icon-512.png", 512, APP_ICON_SCALE);
