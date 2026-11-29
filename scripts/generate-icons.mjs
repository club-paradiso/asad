/**
 * Generates the PWA icons and the square brand icon.
 *
 * This used to be a hand-written PNG encoder drawing three stacked bars — the
 * committed / current / anticipated chunk states. That mark described the
 * console's mechanism; it did not describe the product, and it could not draw
 * the one the brand now has (a question mark whose dot is a check), because a
 * pixel-buffer encoder cannot draw a curve.
 *
 * So it rasterises the real SVG in the browser that is already a dev
 * dependency, which also means the icon and the in-app `<Mark>` can never
 * drift: both are the same path data.
 *
 * Run with `npm run icons`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { chromiumLaunchOptions } from "./browser.mjs";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "icons");

// The airmail palette (src/app/globals.css). Kept in step with <Mark>, whose
// path data is repeated here: tile, letter and period.
const ENVELOPE = "#f2f5fb";
const AIRMAIL = "#1d44a6";
const RED = "#cf2a26";

const TILE = "M0 7a7 7 0 0 1 7-7h18a7 7 0 0 1 7 7v18a7 7 0 0 1-7 7H7a7 7 0 0 1-7-7Z";
const LETTER = "M8.6 24.4 14.9 7.6h2.2l6.3 16.8M11.1 18.4h9.8";

/**
 * The mark at icon scale. `full` fills the whole square with airmail blue (the
 * launcher crops it to its own shape); otherwise the rounded tile sits on the
 * given ground with an inset.
 */
const mark = (ground, inset, full = false) => `
  <rect width="512" height="512" fill="${full ? AIRMAIL : ground}"/>
  <g transform="translate(${inset}, ${inset}) scale(${(512 - inset * 2) / 32})">
    ${full ? "" : `<path d="${TILE}" fill="${AIRMAIL}"/>`}
    <path d="${LETTER}" fill="none" stroke="#ffffff" stroke-width="3.2" stroke-linecap="square" stroke-linejoin="miter"/>
    <circle cx="26.1" cy="23.4" r="2.3" fill="${RED}"/>
  </g>`;

/**
 * `maskable` gets a much larger inset: Android crops a maskable icon to
 * whatever shape the launcher likes, and anything outside the safe circle
 * (80% of the width) can be cut.
 */
const ICONS = [
  { file: "icon-192.png", size: 192, svg: mark(AIRMAIL, 72, true) },
  { file: "icon-512.png", size: 512, svg: mark(AIRMAIL, 72, true) },
  { file: "icon-maskable-512.png", size: 512, svg: mark(AIRMAIL, 120, true) },
  { file: "favicon.png", size: 64, svg: mark(ENVELOPE, 0) },
  // The square brand icon an embed host or store listing asks for.
  { file: "brand-600.png", size: 600, svg: mark(ENVELOPE, 64) },
];

mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch(chromiumLaunchOptions());
const page = await browser.newPage();

for (const icon of ICONS) {
  await page.setViewportSize({ width: icon.size, height: icon.size });
  await page.setContent(
    `<style>html,body{margin:0;padding:0}svg{display:block}</style>` +
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" ` +
      `width="${icon.size}" height="${icon.size}">${icon.svg}</svg>`,
  );
  const buffer = await page.locator("svg").screenshot({ omitBackground: false });
  writeFileSync(join(OUT, icon.file), buffer);
  console.log(`wrote ${icon.file} (${icon.size}px)`);
}

await browser.close();
