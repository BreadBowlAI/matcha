import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { built, legend } from './built.ts';
import { C } from './colours.ts';
import { icon, logo, logoBox, on } from './logo.ts';
import { hammock } from './scenes.ts';

// Draws the pictures in `assets` that can't be SVG. Run it with `pnpm site:pictures`. It needs
// Matcha's Chromium, and the internet for the fonts.

const fonts =
  'https://fonts.googleapis.com/css2?family=Mona+Sans:wdth,wght@125,700&family=Rethink+Sans:wght@500;600;700&display=block';

interface Picture {
  width: number;
  height: number;
  /** For something small that should be sharp when it is big. */
  scale?: number;
  style?: string;
  body: string;
}

const pictures: Record<string, Picture> = {
  // The size that GitHub wants for a link to the project, too.
  'matcha-banner.png': {
    width: 1280,
    height: 640,
    style: `
      main { border-radius: 32px; background: ${C.matcha}; color: ${C.ink}; text-align: center; }
      .logo { width: 206px; margin: 34px auto 20px; }
      h1 { font: 700 53px/1.06 "Mona Sans"; font-stretch: 125%; letter-spacing: -0.032em; }
      .hammock { position: absolute; top: 189px; left: 107px; width: 1066px; overflow: visible; }`,
    body: `
      <svg class="logo" viewBox="${logoBox}">${logo(on.green)}</svg>
      <h1>Your agent does the web.<br>You drink the matcha.</h1>
      <svg class="hammock" viewBox="0 0 ${hammock.width} ${hammock.height}">${hammock.draw()}</svg>`,
  },
  'matcha-icon.png': {
    width: 512,
    height: 512,
    body: `<svg viewBox="0 0 512 512">${icon(C.matcha, { tile: C.ink })}</svg>`,
  },
  'matcha-icon-how-it-is-built.png': {
    width: 1500,
    height: 900,
    style: `
      main { display: grid; grid-template-columns: 900px 1fr; align-items: center;
        background: ${C.ink}; color: ${C.milk}; font: 500 23px/1.35 "Rethink Sans"; }
      svg { width: 820px; margin: 40px; }
      dl { margin: 0 70px 0 0; }
      dt { color: #c3b1ff; font-size: 44px; font-weight: 700; line-height: 1; }
      dd { margin: 8px 0 26px; }
      p { margin: 0; color: ${C.matcha}; font-weight: 600; }`,
    body: `
      <svg viewBox="0 0 512 512">${built}</svg>
      <div>
        <dl>${legend.map(([number, use]) => `<dt>${number}</dt><dd>${use}</dd>`).join('')}</dl>
        <p>The left side is the right side in a mirror.</p>
      </div>`,
  },
};

const path = process.env.MATCHA_CHROMIUM;
const browser = await chromium.launch(path ? { executablePath: path } : { channel: 'chromium' });
for (const [name, { width, height, style = '', body }] of Object.entries(pictures)) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
  await page.setContent(
    `<link rel="stylesheet" href="${fonts}">
    <style>
      body, h1 { margin: 0; }
      main { position: relative; overflow: hidden; width: ${width}px; height: ${height}px; }
      svg { display: block; }
      svg text { font-family: "Rethink Sans"; }
      ${style}
    </style>
    <main>${body}</main>`,
    { waitUntil: 'networkidle' },
  );
  const file = fileURLToPath(new URL(`../../../assets/${name}`, import.meta.url));
  await page.screenshot({ path: file, omitBackground: true });
  await page.close();
  console.log(file);
}
await browser.close();
