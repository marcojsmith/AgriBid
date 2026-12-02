/**
 * One-off generator for the app icon set in `public/`. The tractor is
 * `scripts/assets/tractor-mark.svg`, traced from a Codex-generated concept, so
 * every output is a crisp vector render. Browser tab favicons are a green
 * tractor on a transparent background (cream in the SVG when the browser is in
 * dark mode), cropped tight so it stays readable at 16 px. App icons (Apple touch, manifest) are a cream tractor on a full-bleed
 * green tile, padded to stay inside the maskable safe zone; they must be
 * opaque because iOS fills transparency with black.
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

/** How the icon is drawn: green mark on transparent, or cream mark on a green tile. */
type Style = "transparent" | "tile";

/**
 * Draws the icon as an SVG string on a 512 px canvas.
 *
 * @param scale - Mark width as a share of the canvas
 * @param style - Transparent background or full-bleed green tile
 * @returns The SVG markup
 */
async function iconSvg(scale: number, style: Style): Promise<string> {
  const mark = await readMark();
  const k = (CANVAS * scale) / mark.w;
  const x = (CANVAS - mark.w * k) / 2;
  const y = (CANVAS - mark.h * k) / 2;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${String(CANVAS)} ${String(CANVAS)}">`,
    style === "tile"
      ? `<rect width="${String(CANVAS)}" height="${String(CANVAS)}" fill="${GREEN}"/>`
      : // Dark browser themes: cream reads against a dark tab bar, green does not.
        // Only the SVG favicon honours this; the PNG fallbacks stay green.
        `<style>@media (prefers-color-scheme: dark){path{fill:${CREAM}}}</style>`,
    `<path fill="${style === "tile" ? CREAM : GREEN}" fill-rule="evenodd" transform="translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${k.toFixed(5)})" d="${mark.d}"/>`,
    `</svg>\n`,
  ].join("");
}

/**
 * Writes a PNG of the icon at one size.
 *
 * @param file - Output file name inside `public/`
 * @param size - Edge length in px
 * @param scale - Mark width as a share of the canvas
 * @param style - Transparent background or full-bleed green tile
 */
async function writePng(
  file: string,
  size: number,
  scale: number,
  style: Style
): Promise<void> {
  const svg = await iconSvg(scale, style);
  const png = await sharp(Buffer.from(svg), { density: 300 })
    .resize(size, size)
    .png()
    .toBuffer();
  await writeFile(path.join(root, "public", file), png);
}

await writeFile(
  path.join(root, "public/favicon.svg"),
  await iconSvg(FAVICON_SCALE, "transparent")
);
await writePng("favicon-32.png", 32, FAVICON_SCALE, "transparent");
await writePng("favicon-16.png", 16, FAVICON_SCALE, "transparent");
await writePng("apple-touch-icon.png", 180, APP_ICON_SCALE, "tile");
await writePng("icon-192.png", 192, APP_ICON_SCALE, "tile");
await writePng("icon-512.png", 512, APP_ICON_SCALE, "tile");
