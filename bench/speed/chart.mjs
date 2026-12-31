// Draws one picture with bars from measured numbers: chart.mjs <chart.json> <picture.png>
// { title, about, bars: [{ name, about, value, says, isMatcha }], notes: [text] }
// The bars start at zero and are as long as their value: nothing is cut off.
import { readFileSync } from 'node:fs';
import { C } from '../../apps/site/src/colours.ts';
import { logo, logoBox, on } from '../../apps/site/src/logo.ts';
import { chromium } from '../sites/playwright.mjs';

const [, , from, to] = process.argv;
const chart = JSON.parse(readFileSync(from, 'utf8'));
const [WIDE, HIGH] = [1600, 900];
const most = Math.max(...chart.bars.map((bar) => bar.value));
/** What the longest bar may take, so that its number still has room behind it. */
const ROOM = 1180;

const bar = ({ name, about, value, says, isMatcha }) => `
  <li class="${isMatcha ? 'matcha' : ''}">
    <p><b>${name}</b> ${about}</p>
    <div><i style="width: ${(ROOM * value) / most}px"></i><strong>${says}</strong></div>
  </li>`;

const page = `<!doctype html><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Mono:wght@500&family=Mona+Sans:wdth,wght@125,700&family=Rethink+Sans:wght@500;700&display=block">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { position: relative; width: ${WIDE}px; height: ${HIGH}px; padding: 150px 90px 0; background: ${C.ink}; color: ${C.milk};
    font: 500 28px/1.35 "Rethink Sans"; -webkit-font-smoothing: antialiased; }
  h1 { font: 700 60px/1.06 "Mona Sans"; font-stretch: 125%; letter-spacing: -0.032em; }
  h1 + p { margin-top: 14px; font-size: 30px; opacity: .85; }
  ul { margin-top: 48px; padding: 0; list-style: none; display: grid; gap: 30px; }
  li p { opacity: .8; }
  li b { font-weight: 700; }
  .matcha p { opacity: 1; }
  li div { display: flex; align-items: center; gap: 18px; margin-top: 8px; }
  i { display: block; height: 38px; border-radius: 0 6px 6px 0; background: #7F9A8E; }
  .matcha i { background: ${C.matcha}; }
  strong { font: 700 38px/1 "Mona Sans"; font-stretch: 125%; letter-spacing: -0.03em; white-space: nowrap; }
  small { position: absolute; left: 90px; right: 90px; bottom: 44px; font-size: 21px; line-height: 1.45; opacity: .75; }
  .logo { position: absolute; top: 52px; left: 90px; width: 210px; }
  .site { position: absolute; top: 58px; right: 90px; font: 500 24px "DM Mono"; letter-spacing: -0.03em; opacity: .8; }
</style>
<svg class="logo" viewBox="${logoBox}">${logo(on.dark)}</svg>
<span class="site">github.com/BreadBowlAI/matcha</span>
<h1>${chart.title}</h1>
<p>${chart.about}</p>
<ul>${chart.bars.map(bar).join('')}</ul>
<small>${chart.notes.join(' ')}</small>`;

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM,
  chromiumSandbox: false,
});
const view = await browser.newPage({
  viewport: { width: WIDE, height: HIGH },
  deviceScaleFactor: 2,
});
await view.setContent(page, { waitUntil: 'networkidle' });
await view.evaluate(() => document.fonts.ready);
await view.screenshot({ path: to });
await browser.close();
