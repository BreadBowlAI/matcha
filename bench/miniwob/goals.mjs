// Opens each task once to read what its words are, for the prompts.
// goals.mjs <address of serve.mjs> <tasks, like click-link,enter-date> <seeds, like 201,202> <file for the answer>
import { writeFileSync } from 'node:fs';
import { chromium } from '../sites/playwright.mjs';

const [, , url, tasks, seeds, out] = process.argv;
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM,
  chromiumSandbox: false,
});
const goals = {};
for (const seed of seeds.split(',')) {
  for (const task of tasks.split(',')) {
    const page = await browser.newPage();
    await page.goto(`${url}/miniwob/${task}.html?seed=${seed}&run=goals`);
    await page.waitForFunction('WOB_TASK_READY && window.__goal !== undefined');
    goals[`${task}@${seed}`] = await page.evaluate('window.__goal');
    await page.close();
  }
}
writeFileSync(out, JSON.stringify(goals, null, 1));
await browser.close();
