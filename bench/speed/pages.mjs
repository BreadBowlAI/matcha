// The same work through the pages of the site, with a Playwright script. No AI, and no needless waiting:
// it goes on as soon as the next thing is there.
// pages.mjs <site url> <file with the sign-in> <file|read|tick> <rows.json> <how many pages at once> <answers.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '../sites/playwright.mjs';

const [, , url, state, job, table, atOnce, out] = process.argv;
const rows = JSON.parse(readFileSync(table, 'utf8'));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM,
  chromiumSandbox: false,
});
const context = await browser.newContext({ storageState: state });
const pages = await Promise.all(Array.from({ length: Number(atOnce) }, () => context.newPage()));
// The browser runs and is warm before the clock starts, as it is for Matcha.
await Promise.all(pages.map((page) => page.goto(url, { waitUntil: 'domcontentloaded' })));

const jobs = {
  async file(page, { repo, title, text }) {
    await page.goto(`${url}/northwind/${repo}/issues/new`, { waitUntil: 'commit' });
    await page.getByRole('textbox', { name: 'Title' }).fill(title);
    await page.getByPlaceholder('Leave a comment').fill(text);
    await page.getByRole('button', { name: 'Create Issue' }).click();
    await page.waitForURL(/\/issues\/\d+$/, { waitUntil: 'commit' });
    return page.url();
  },
  async read(page, { repo, number }) {
    await page.goto(`${url}/northwind/${repo}/issues/${number}`, { waitUntil: 'commit' });
    const state = await page.locator('.issue-state-label').first().innerText();
    const title = await page.locator('#issue-title-display h1').first().innerText();
    return { repo, number, title: title.replace(/\s*#\d+$/, ''), state: state.trim() };
  },
  async tick(page, { id }) {
    await page.goto(`${url}/tasks/${id}`, { waitUntil: 'commit' });
    await page.getByRole('button', { name: 'Mark task done!' }).click();
    await page.getByRole('button', { name: 'Mark as undone' }).waitFor();
    return id;
  },
};

const answers = [];
let next = 0;
const started = performance.now();
await Promise.all(
  pages.map(async (page) => {
    while (next < rows.length) {
      const at = next++;
      answers[at] = await jobs[job](page, rows[at]);
    }
  }),
);
const ms = Math.round(performance.now() - started);
writeFileSync(out, JSON.stringify(answers));
await browser.close();
console.log(ms);
