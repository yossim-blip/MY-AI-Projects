// Regenerates app/public/icons/*.png from an inline SVG using Playwright's Chromium.
// Usage: node scripts/make-icons.mjs
import { chromium } from "@playwright/test";

const glyph = (scale) => `
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)" fill="none" stroke="#22d3ee" stroke-width="28" stroke-linecap="round">
    <path d="M120 130v252M392 130v252M120 200h272M120 312h272"/>
    <rect x="160" y="140" width="56" height="60" fill="#22d3ee" stroke="none" rx="6"/>
    <rect x="248" y="252" width="84" height="60" fill="#22d3ee" stroke="none" rx="6"/>
  </g>`;
const svg = (scale, radius) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><rect width="512" height="512" rx="${radius}" fill="#0b1220"/>${glyph(scale)}</svg>`;

const jobs = [
  ["icon-192.png", 192, svg(1, 96)],
  ["icon-512.png", 512, svg(1, 96)],
  ["icon-512-maskable.png", 512, svg(0.7, 0)], // full-bleed, glyph inside the 80% safe zone
];
const browser = await chromium.launch();
for (const [file, size, markup] of jobs) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<body style="margin:0;background:transparent"><div style="width:${size}px;height:${size}px">${markup.replace('width="512" height="512"', `width="${size}" height="${size}"`)}</div></body>`);
  await page.screenshot({ path: `app/public/icons/${file}`, omitBackground: true });
  await page.close();
}
await browser.close();
