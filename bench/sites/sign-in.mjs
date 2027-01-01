// Signs in once, the way a person does, for the tools that take a saved sign-in.
// sign-in.mjs <site url> <gitea|vikunja|pretalx|redmine|ghost> <file to save it in> [port of a Chrome that gets it too]
import { chromium } from './playwright.mjs';

const [, , url, kind, file, port] = process.argv;
const ways = {
  gitea: ['/user/login', '#user_name', '#password', 'ada'],
  vikunja: ['/login', '#username', '#password', 'ada'],
  pretalx: ['/orga/login/', '#id_login_email', '[name=login_password]', 'ada@example.org'],
  redmine: ['/login', '#username', '#password', 'ada'],
  ghost: ['/ghost/#/signin', '[name=identification]', '[name=password]', 'ada@example.org'],
};
const [login, name, word, user] = ways[kind];

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM,
  chromiumSandbox: false,
});
const context = await browser.newContext();
const page = await context.newPage();
await page.goto(url + login);
await page.fill(name, user);
await page.fill(word, 'tea-and-toast-42');
await page.press(word, 'Enter');
await page.waitForURL((now) => !/login|signin/.test(now.pathname + now.hash), { timeout: 20_000 });
await page.waitForTimeout(500);
const state = await context.storageState({ path: file });
await browser.close();

if (port) {
  const other = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const [its] = other.contexts();
  await its.addCookies(state.cookies);
  const tab = its.pages()[0] ?? (await its.newPage());
  for (const { origin, localStorage } of state.origins) {
    await tab.goto(origin);
    await tab.evaluate((all) => {
      for (const { name, value } of all) window.localStorage.setItem(name, value);
    }, localStorage);
  }
  await tab.goto('about:blank');
  await other.close();
}
