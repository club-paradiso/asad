// npm run icons regenerates the launcher and kiosk artwork from Mark's paths.
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { chromiumLaunchOptions } from "./browser.mjs";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "icons");

const paths = JSON.parse(readFileSync(new URL("../src/components/brand/gu.json", import.meta.url)));
const portrait = paths.map(([color, d]) => `<path d="${d}" fill="${color}"/>`).join("");
const mark = (inset) => `
  <rect width="512" height="512" fill="#214de2"/>
  <g transform="translate(${inset}, ${inset}) scale(${(512 - inset * 2) / 32})"
    stroke="#151932" stroke-width="1.65" stroke-linejoin="round">${portrait}</g>`;
/**
 * `maskable` gets a much larger inset: Android crops a maskable icon to
 * whatever shape the launcher likes, and anything outside the safe circle
 * (80% of the width) can be cut.
 */
const ICONS = [
  { file: "icon-192.png", size: 192, svg: mark(36) },
  { file: "icon-512.png", size: 512, svg: mark(36) },
  { file: "icon-maskable-512.png", size: 512, svg: mark(68) },
  { file: "favicon.png", size: 64, svg: mark(16) },
  // The square brand icon an embed host or store listing asks for.
  { file: "brand-600.png", size: 600, svg: mark(36) },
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

const font = readFileSync(new URL("../node_modules/@fontsource-variable/public-sans/files/public-sans-latin-wght-normal.woff2", import.meta.url)).toString("base64");
await page.setViewportSize({ width: 522, height: 160 });
await page.setContent(`<style>
  @font-face { font-family: Public; src: url(data:font/woff2;base64,${font}); font-weight: 100 900; }
  body { margin: 0; display:flex; align-items:center; height:100%; gap:14px; }
  strong { font: 900 119px Public; letter-spacing:-.055em; color:#214de2; transform:skew(-9deg); }
  </style><svg width="150" height="150" viewBox="0 0 32 32" stroke="#151932"
  stroke-linejoin="round" stroke-width="1.65">${portrait}</svg><strong>ASAD.</strong>`);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: join(OUT, "..", "asad-lockup.png"), omitBackground: true });
await browser.close();
