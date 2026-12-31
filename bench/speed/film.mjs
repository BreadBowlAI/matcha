// Draws the race as pictures, one for each moment of a film. All times in it are measured: they come from
// race.py with FILM=1. Nothing is made faster or slower, but for the one part that says so on the screen.
// film.mjs <film.json> <folder for the pictures> [one moment in seconds, to look at]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { C } from '../../apps/site/src/colours.ts';
import { agent, bowl, circle } from '../../apps/site/src/kit.ts';
import { logo, logoBox, on } from '../../apps/site/src/logo.ts';
import { chromium } from '../sites/playwright.mjs';

const [, , from, folder, moment] = process.argv;
/**
 * { rows, script: { ms, seen: [ms] }, matcha: { ms, seen: [ms] }, notes: [text],
 *   words: { things, todo, script, command, done, end } } like "tasks", "to tick off" and "ticked off"
 */
const race = JSON.parse(readFileSync(from, 'utf8'));
// The moments count from when a way is started. The clock of the script only starts when its browser is open.
const early = Math.max(0, race.script.seen.at(-1) - race.script.ms);
race.script.seen = race.script.seen.map((ms) => ms - early);
const FRAMES = 30;
const [WIDE, HIGH] = [1920, 1080];
const seconds = (ms) => (ms / 1000).toFixed(1);
const short = (ms) => (ms < 9950 ? seconds(ms) : Math.round(ms / 1000));
const inWords = (ms) => {
  const all = Math.round(ms / 1000);
  return all < 60 ? `${short(ms)} s` : `${Math.floor(all / 60)} min ${all % 60} s`;
};
const thousands = (count) => count.toLocaleString('en-US');

// The parts of the film, in seconds.
const INTRO = 2.6;
const RACE = race.matcha.ms / 1000;
const HOLD = 1.6;
const QUICK = 3;
const REST = 0.9;
const END = 4.5;
const starts = [0];
for (const part of [INTRO, RACE, HOLD, QUICK, REST, END]) starts.push(starts.at(-1) + part);
const [, atRace, atHold, atQuick, atRest, atEnd, over] = starts;

/** What the clock of the race says at some moment of the film, in ms. */
function clockAt(time) {
  if (time < atRace) return 0;
  if (time < atQuick) return (time - atRace) * 1000;
  const from = (atQuick - atRace) * 1000;
  // Slow at both ends, so that people see that it goes quicker.
  const part = Math.min(1, (time - atQuick) / QUICK);
  const eased = part < 0.5 ? 2 * part * part : 1 - (-2 * part + 2) ** 2 / 2;
  return from + (race.script.ms - from) * eased;
}

const COLUMNS = 40;
const [STEP, SIZE] = [19, 14];
const lines = Math.ceil(race.rows / COLUMNS);
const grid = (name) =>
  `<svg class="grid" id="${name}" viewBox="0 0 ${COLUMNS * STEP - STEP + SIZE} ${lines * STEP - STEP + SIZE}">${Array.from(
    { length: race.rows },
    (_, at) =>
      `<rect x="${(at % COLUMNS) * STEP}" y="${Math.floor(at / COLUMNS) * STEP}" width="${SIZE}" height="${SIZE}" rx="4"/>`,
  ).join('')}</svg>`;

const card = (name, title, about) => `
  <section class="${name}">
    <header><h2>${title}</h2><p>${about}</p></header>
    ${grid(name)}
    <footer><b class="count">0</b><span class="says"></span></footer>
  </section>`;

const busy = `<svg class="busy" viewBox="0 0 200 230">${agent({
  at: [100, 104],
  eyes: 'tired',
  limbs: C.milk,
  arms: [
    [-54, 14, -66, 46],
    [48, 30, 52, 56],
  ],
})}</svg>`;
const calm = `<svg class="calm" viewBox="0 0 230 230">${agent({
  at: [100, 104],
  eyes: 'happy',
  limbs: C.milk,
  flip: true,
  arms: [
    [-50, -4, -78, 2],
    [44, 34, 30, 48],
  ],
})}${bowl(178, 92, 0.62)}${circle(178, 112, 9, C.coral)}</svg>`;

const page = `<!doctype html><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=Mona+Sans:wdth,wght@125,700&family=Rethink+Sans:wght@500;600;700&display=block">
<style>
  * { box-sizing: border-box; margin: 0; }
  body { width: ${WIDE}px; height: ${HIGH}px; overflow: hidden; background: ${C.ink}; color: ${C.milk};
    font: 500 30px/1.35 "Rethink Sans"; -webkit-font-smoothing: antialiased; }
  h1, h2, .count, .clock b, .big { font: 700 1em/1.02 "Mona Sans"; font-stretch: 125%; letter-spacing: -0.032em; }
  main > div { position: absolute; inset: 0; }
  .logo { position: absolute; top: 48px; left: 80px; width: 236px; }
  .site { position: absolute; top: 56px; right: 80px; font: 500 28px "DM Mono"; letter-spacing: -0.03em; opacity: .8; }

  #intro { display: grid; align-content: center; justify-items: center; text-align: center; gap: 34px; }
  #intro h1 { font-size: 148px; color: ${C.matcha}; }
  #intro p { font-size: 46px; }

  .clock { position: absolute; top: 40px; left: 0; right: 0; text-align: center; }
  .clock b { display: block; font-size: 84px; font-variant-numeric: tabular-nums; }
  .clock span { display: inline-block; margin-top: 8px; padding: 4px 22px; border-radius: 99px; font-size: 26px; font-weight: 700;
    background: ${C.butter}; color: ${C.ink}; }
  section { position: absolute; top: 246px; width: 850px; height: 762px; padding: 38px 46px 0; border-radius: 40px; background: ${C.forest}; }
  section.script { left: 80px; }
  section.matcha { right: 80px; }
  h2 { font-size: 44px; }
  header p { margin-top: 8px; font-size: 28px; opacity: .85; }
  .matcha header p { font: 500 24px/38px "DM Mono"; letter-spacing: -0.03em; white-space: nowrap; }
  .grid { display: block; width: 758px; margin-top: 30px; overflow: visible; }
  .grid rect { fill: ${C.milk}; fill-opacity: .1; }
  .script .on { fill: ${C.coral}; fill-opacity: 1; }
  .matcha .on { fill: ${C.matcha}; fill-opacity: 1; }
  footer { display: flex; align-items: baseline; gap: 22px; margin-top: 26px; }
  .count { font-size: 92px; }
  .says { font-size: 32px; font-weight: 600; }
  .busy, .calm { position: absolute; top: 66px; width: 176px; overflow: visible; }
  .busy { left: 520px; }
  .calm { left: 1622px; width: 202px; }

  #end { display: grid; align-content: center; justify-items: center; text-align: center; }
  #end .big { font-size: 208px; color: ${C.matcha}; }
  #end h1 { margin-top: 14px; font-size: 62px; }
  #end .more { margin-top: 40px; font-size: 38px; }
  #end code { display: block; margin-top: 46px; padding: 20px 40px; border-radius: 24px; background: ${C.forest};
    font: 500 34px "DM Mono"; letter-spacing: -0.03em; color: ${C.matcha}; }
  #end small { position: absolute; bottom: 46px; left: 160px; right: 160px; font-size: 25px; line-height: 1.4; opacity: .75; }
</style>
<main>
  <div id="intro"><h1>${thousands(race.rows)} ${race.words.things} ${race.words.todo}.</h1><p>Same website, same computer. Go.</p></div>
  <div id="race">
    <div class="clock"><b></b><span></span></div>
    ${card('script', 'A script that clicks', race.words.script)}
    ${card('matcha', 'Matcha', race.words.command)}
    ${busy}${calm}
  </div>
  <div id="end">
    <p class="big">${Math.round(race.script.ms / race.matcha.ms)}× faster</p>
    <h1>than a script that clicks through the pages</h1>
    <p class="more">${thousands(race.rows)} ${race.words.things} ${race.words.done} in ${short(race.matcha.ms)} seconds, and every one right.<br>
      ${race.words.end}</p>
    <code>github.com/BreadBowlAI/matcha</code>
    <small>${race.notes.join(' ')}</small>
  </div>
  <svg class="logo" viewBox="${logoBox}">${logo(on.dark)}</svg>
  <span class="site">open source</span>
</main>`;

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM,
  chromiumSandbox: false,
});
const view = await browser.newPage({ viewport: { width: WIDE, height: HIGH } });
await view.setContent(page, { waitUntil: 'networkidle' });
await view.evaluate(() => document.fonts.ready);

/** How much of a part is there: it comes and goes in a third of a second. */
const FADE = 0.3;
const between = (time, start, end) =>
  Math.max(0, Math.min(1, (time - start) / FADE + (start === 0 ? 1 : 0), (end - time) / FADE));

function sceneAt(time) {
  const clock = clockAt(time);
  const done = (one) => one.seen.filter((ms) => ms <= clock).length;
  const isDone = (one) => clock >= one.ms;
  const stopped = (one, words) => (isDone(one) ? `done in ${inWords(one.ms)}` : words);
  return {
    parts: {
      intro: between(time, 0, atRace - 0.1),
      race: between(time, atRace - 0.4, atEnd),
      end: between(time, atEnd, over + 1),
    },
    clock: clock < 60_000 ? `${seconds(clock)} s` : inWords(clock),
    note: time >= atQuick && time < atRest ? 'fast forward' : '',
    script: {
      count: isDone(race.script) ? race.rows : done(race.script),
      says: stopped(race.script, race.words.done),
    },
    matcha: {
      count: isDone(race.matcha) ? race.rows : done(race.matcha),
      says: stopped(race.matcha, race.words.done),
    },
  };
}

const show = (time) =>
  view.evaluate((scene) => {
    const find = (what) => document.querySelector(what);
    for (const [name, part] of Object.entries(scene.parts)) find(`#${name}`).style.opacity = part;
    find('.clock b').textContent = scene.clock;
    find('.clock span').textContent = scene.note;
    find('.clock span').style.visibility = scene.note ? 'visible' : 'hidden';
    for (const name of ['script', 'matcha']) {
      const { count, says } = scene[name];
      find(`.${name} .count`).textContent = count.toLocaleString('en-US');
      find(`.${name} .says`).textContent = says;
      document.querySelectorAll(`#${name} rect`).forEach((one, at) => {
        one.classList.toggle('on', at < count);
      });
    }
  }, sceneAt(time));

mkdirSync(folder, { recursive: true });
const frames = Math.round(over * FRAMES);
const all = moment === undefined ? Array.from({ length: frames }, (_, at) => at) : [];
if (moment !== undefined) {
  await show(Number(moment));
  await view.screenshot({ path: `${folder}/at-${moment}.png` });
}
let [last, picture] = ['', undefined];
for (const at of all) {
  const time = at / FRAMES;
  const now = JSON.stringify(sceneAt(time));
  if (now !== last) {
    await show(time);
    picture = await view.screenshot({ type: 'png' });
    last = now;
  }
  writeFileSync(`${folder}/${String(at + 1).padStart(5, '0')}.png`, picture);
}
await browser.close();
console.log(
  JSON.stringify({ frames, seconds: over, parts: { atRace, atHold, atQuick, atRest, atEnd } }),
);
