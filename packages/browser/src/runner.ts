import { readFile, rename, writeFile } from 'node:fs/promises';
import {
  type Runner,
  type Secret,
  SHORTEST_SECRET,
  type ToHide,
  type WayOutcome,
} from '@matcha/core';
import {
  type Action,
  MatchaError,
  type Observation,
  siteCovers,
  type TabInfo,
} from '@matcha/protocol';
import {
  addressFor,
  type Fetched,
  fillText,
  readResult,
  type Sheet,
  type Step,
  type Way,
} from '@matcha/shortcuts';
import type { BrowserContext, Frame, Locator, Page } from 'playwright-core';
import { checkAddress } from './addresses.ts';

const ACT_MS = 5_000;
const LOAD_MS = 20_000;
const BIGGEST_BODY = 10_000_000;

interface Options {
  context: BrowserContext;
  secrets: () => Promise<Secret[]>;
  sessionFile: string;
  allowPrivate: boolean;
  saveEveryMs: number;
}

interface Tab {
  page: Page;
  notices: string[];
}

interface Session {
  cookies: Awaited<ReturnType<BrowserContext['cookies']>>;
  tabs: string[];
}

/** Drives one Chromium. Wrap it in `sealed` before giving it to anyone. */
export class ChromiumRunner implements Runner {
  readonly gone: Promise<void>;
  readonly #options: Options;
  readonly #context: BrowserContext;
  readonly #tabs = new Map<string, Tab>();
  readonly #typed = new Set<string>();
  readonly #timer: NodeJS.Timeout;
  #nextTab = 1;
  #saving: Promise<void> = Promise.resolve();
  #closing: Promise<void> | undefined;

  constructor(options: Options) {
    this.#options = options;
    this.#context = options.context;
    this.#timer = setInterval(() => void this.#save().catch(() => {}), options.saveEveryMs);
    this.#timer.unref();
    this.gone = new Promise((resolve) => {
      this.#context.once('close', () => {
        clearInterval(this.#timer);
        resolve();
      });
    });
  }

  /** Passwords seen in password fields, so they stay hidden even if the page reveals them. */
  typedPasswords(): ToHide[] {
    return [...this.#typed].map((value) => ({ name: 'typed password', value }));
  }

  async tabs(): Promise<TabInfo[]> {
    return Promise.all([...this.#tabs.keys()].map((id) => this.#info(id)));
  }

  async openTab(url?: string): Promise<TabInfo> {
    const address = url === undefined ? undefined : checkAddress(url, this.#options.allowPrivate);
    const id = this.#adopt(await this.#context.newPage());
    if (address) await this.#visit(id, address);
    return this.#info(id);
  }

  async closeTab(id: string): Promise<void> {
    await this.#tab(id).page.close();
  }

  async go(id: string, url: string): Promise<TabInfo> {
    this.#tab(id);
    await this.#visit(id, checkAddress(url, this.#options.allowPrivate));
    return this.#info(id);
  }

  async observe(id: string): Promise<Omit<Observation, 'cut'>> {
    const tab = this.#tab(id);
    await tab.page.waitForLoadState('domcontentloaded', { timeout: LOAD_MS }).catch(() => {});
    await this.#rememberPasswords(tab.page);
    const page = await tab.page.ariaSnapshot({ mode: 'ai', timeout: ACT_MS });
    // Look again: a password may have been filled in while we were reading.
    await this.#rememberPasswords(tab.page);
    const notices = tab.notices.splice(0);
    return { ...(await this.#info(id)), page, hidden: [], notices };
  }

  async act(id: string, action: Action): Promise<TabInfo> {
    const { page } = this.#tab(id);
    switch (action.do) {
      case 'click':
        await (await this.#find(page, action.ref)).click({ timeout: ACT_MS });
        break;
      case 'type': {
        const field = await this.#find(page, action.ref);
        await field.fill(action.text, { timeout: ACT_MS });
        if (action.enter) await field.press('Enter', { timeout: ACT_MS });
        break;
      }
      case 'choose':
        await (await this.#find(page, action.ref)).selectOption(
          { label: action.option },
          { timeout: ACT_MS },
        );
        break;
      case 'press':
        await page.keyboard.press(action.key);
        break;
      case 'scroll':
        await page.keyboard.press(action.to === 'down' ? 'PageDown' : 'PageUp');
        break;
    }
    await page.waitForLoadState('load', { timeout: 3_000 }).catch(() => {});
    return this.#info(id);
  }

  async fill(id: string, ref: string, name: string): Promise<void> {
    const { page } = this.#tab(id);
    const secret = (await this.#options.secrets()).find((item) => item.name === name);
    if (!secret)
      throw new MatchaError('NOT_FOUND', `This environment has no secret called ${name}.`);
    // Hold on to this exact field. If the page changes under us, filling fails instead of
    // landing somewhere we did not check.
    const field = await (await this.#find(page, ref)).elementHandle({ timeout: ACT_MS });
    const frame = await field?.ownerFrame();
    if (!field || !frame) throw stale(ref);
    for (let at: Frame | null = frame; at; at = at.parentFrame()) {
      if (!secret.sites.some((site) => siteCovers(site, at?.url() ?? ''))) {
        throw new MatchaError(
          'NOT_ALLOWED',
          `${name} may only be used on ${secret.sites.join(', ')}, over https. Only the owner can change that.`,
        );
      }
    }
    // Otherwise a page could talk the agent into posting a password as a comment.
    if (
      secret.kind === 'login' &&
      (await field.getAttribute('type'))?.toLowerCase() !== 'password'
    ) {
      throw new MatchaError('NOT_ALLOWED', `${name} is a login. It only goes in password fields.`);
    }
    try {
      await field.fill(secret.value, { timeout: ACT_MS });
    } catch {
      throw new MatchaError('BAD_INPUT', `${ref} is not a field that can be filled.`);
    }
    if ((await field.inputValue()) !== secret.value) {
      throw new MatchaError('SITE_CHANGED', 'The field did not keep the full value.');
    }
  }

  async tryWay(
    sheet: Sheet,
    shortcut: string,
    index: number,
    inputs: Record<string, string>,
  ): Promise<WayOutcome> {
    const way = sheet.shortcuts[shortcut]?.ways[index];
    if (!way) throw new MatchaError('NOT_FOUND', `${shortcut} has no way number ${index + 1}.`);
    const address = checkAddress(addressFor(sheet, way, inputs), this.#options.allowPrivate);
    const page = await this.#context.newPage();
    try {
      const fetched =
        way.via === 'request'
          ? await requestFrom(page, address, way.headers)
          : await openAndRead(page, address, way, inputs);
      return readResult(sheet, way.read, fetched);
    } catch (error) {
      return { ok: false, reason: 'broken', problem: firstLine(error) };
    } finally {
      await page.close().catch(() => {});
    }
  }

  /** Brings back what Chromium forgets: cookies without an end date, and open tabs. */
  async restore(): Promise<void> {
    const text = await readFile(this.#options.sessionFile, 'utf8').catch(() => undefined);
    if (!text) return;
    const session = JSON.parse(text) as Session;
    await this.#context.addCookies(session.cookies);
    await Promise.all(
      session.tabs.map(async (url) => {
        const id = this.#adopt(await this.#context.newPage());
        await this.#visit(id, url).catch(() => {
          this.#tabs.get(id)?.notices.push(`Could not reopen ${url}`);
        });
      }),
    );
  }

  close(): Promise<void> {
    this.#closing ??= (async () => {
      try {
        await this.#save();
      } finally {
        await this.#context.close();
      }
    })();
    return this.#closing;
  }

  /** One save at a time, and never a half-written file. */
  #save(): Promise<void> {
    const save = async () => {
      const cookies = (await this.#context.cookies()).filter((cookie) => cookie.expires === -1);
      const tabs = [...this.#tabs.values()]
        .map(({ page }) => page.url())
        .filter((url) => /^https?:/.test(url));
      const file = this.#options.sessionFile;
      const session: Session = { cookies, tabs };
      await writeFile(`${file}.new`, JSON.stringify(session), { mode: 0o600 });
      await rename(`${file}.new`, file);
    };
    this.#saving = this.#saving.catch(() => {}).then(save);
    return this.#saving;
  }

  #adopt(page: Page): string {
    const id = `t${this.#nextTab++}`;
    const notices: string[] = [];
    this.#tabs.set(id, { page, notices });
    page.on('close', () => this.#tabs.delete(id));
    page.on('crash', () => notices.push('The page crashed. Go to an address to start again.'));
    page.on('popup', (popup) => notices.push(`A new tab opened: ${this.#adopt(popup)}`));
    page.on('download', () => notices.push('The page offered a download. Downloads are off.'));
    page.on('dialog', async (dialog) => {
      notices.push(`The page showed a ${dialog.type()} and it was dismissed: ${dialog.message()}`);
      await dialog.dismiss().catch(() => {});
    });
    return id;
  }

  #tab(id: string): Tab {
    const tab = this.#tabs.get(id);
    if (!tab) throw new MatchaError('NOT_FOUND', `There is no tab ${id}.`);
    return tab;
  }

  async #info(id: string): Promise<TabInfo> {
    const { page } = this.#tab(id);
    return { tab: id, url: page.url(), title: await page.title().catch(() => '') };
  }

  async #visit(id: string, address: string): Promise<void> {
    const { page } = this.#tab(id);
    try {
      await page.goto(address, { waitUntil: 'domcontentloaded', timeout: LOAD_MS });
    } catch (error) {
      throw new MatchaError('SITE_CHANGED', `The page did not load. ${firstLine(error)}`);
    }
  }

  async #find(page: Page, ref: string): Promise<Locator> {
    if (!/^(f\d+)?e\d+$/.test(ref)) throw new MatchaError('BAD_INPUT', 'A ref looks like e3.');
    const found = page.locator(`aria-ref=${ref}`);
    if ((await found.count().catch(() => 0)) !== 1) throw stale(ref);
    return found;
  }

  async #rememberPasswords(page: Page): Promise<void> {
    for (const frame of page.frames()) {
      const fields = await frame
        .locator('input[type=password]')
        .all()
        .catch(() => []);
      for (const field of fields) {
        const value = await field.inputValue({ timeout: 500 }).catch(() => '');
        if (value.length >= SHORTEST_SECRET) this.#typed.add(value);
      }
    }
  }
}

/**
 * Asks the site for data from inside the browser, so it uses the real login.
 * It starts from an empty page we make ourselves, on the site's own origin, so none of
 * the site's code runs next to ours.
 */
async function requestFrom(
  page: Page,
  address: string,
  headers: Record<string, string>,
): Promise<Fetched> {
  const blank = new URL('/__matcha_blank', address).href;
  await page.route(blank, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html>' }),
  );
  await page.goto(blank, { timeout: LOAD_MS });
  return page.evaluate(
    async ({ address, headers, timeout, biggest }) => {
      const signal = AbortSignal.timeout(timeout);
      const response = await fetch(address, { headers, credentials: 'include', signal });
      const body = await response.text();
      if (body.length > biggest) throw new Error('The answer was too big.');
      return { status: response.status, url: response.url, body };
    },
    { address, headers, timeout: LOAD_MS, biggest: BIGGEST_BODY },
  );
}

/** Opens an address, does any known steps, and reads the page once the browser has built it. */
async function openAndRead(
  page: Page,
  address: string,
  way: Extract<Way, { via: 'page' }>,
  inputs: Record<string, string>,
): Promise<Fetched> {
  const response = await page.goto(address, { waitUntil: 'domcontentloaded', timeout: LOAD_MS });
  for (const step of way.steps) await take(page, step, inputs);
  const { rows, empty } = way.read;
  const ready = page.locator(empty ? `${rows}, ${empty}` : rows).first();
  // Not showing up is fine here. The reader decides what it means.
  await ready.waitFor({ state: 'attached', timeout: ACT_MS }).catch(() => {});
  return { status: response?.status() ?? 200, url: page.url(), body: await page.content() };
}

async function take(page: Page, step: Step, inputs: Record<string, string>): Promise<void> {
  if ('click' in step) await page.locator(step.click).first().click({ timeout: ACT_MS });
  else if ('press' in step) await page.keyboard.press(step.press);
  else await page.locator(step.into).first().fill(fillText(step.type, inputs), { timeout: ACT_MS });
}

const stale = (ref: string) =>
  new MatchaError('REF_STALE', `${ref} is not on the page any more. Observe the tab again.`);

/** Playwright's errors carry long logs with page content. The first line is enough. */
const firstLine = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? '';
