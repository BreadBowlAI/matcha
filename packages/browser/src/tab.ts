import { setTimeout as sleep } from 'node:timers/promises';
import {
  BOT_CHECK,
  boxesIn,
  type Extra,
  findNamed,
  hide,
  hideRandom,
  hideTokens,
  isBotCheck,
  type Kind,
  type Look,
  noTab,
  type Scope,
  type Target,
  tidy,
  type Use,
  withExtras,
} from '@matcha/core';
import { commandIn, MatchaError, type RequestInfo, type TabInfo } from '@matcha/protocol';
import type {
  ElementHandle,
  Frame,
  JSHandle,
  Locator,
  Page,
  Request,
  Response,
} from 'playwright-core';
import { behindBox, openBox } from './cover.ts';
import { countDrawings } from './drawings.ts';
import { ACT_MS } from './hands.ts';
import { FRAME_MS, fileIn, frameOf, Loading, outlineOf, soon } from './loading.ts';
import { PasskeyDevice } from './passkeys.ts';
import type { Secrets } from './secrets.ts';
import { Trail } from './trail.ts';
import { shownFields } from './uploading.ts';

export const LOAD_MS = 20_000;
/** The longest we watch a page after an action before saying what changed. */
const SETTLE_MS = 3_000;
/** A page where nothing moved for this long will not bring what is missing any more. */
export const STILL_MS = 1_500;
const MOST_REQUESTS = 300;

interface Options {
  /** What the agent calls the environment that it is in. */
  name: string;
  id: string;
  page: Page;
  secrets: Secrets;
  /** Requests have a number of their own in the whole environment. */
  nextRequest: () => number;
  /** What a new tab asked its site for before anyone could listen. */
  early?: Request[];
}

/** One tab: its page, what the agent saw of it, and what was done there. */
export class Tab {
  readonly id: string;
  readonly page: Page;
  readonly notices: string[] = [];
  readonly loading: Loading;
  readonly trail = new Trail();
  readonly device: Promise<PasskeyDevice>;
  /** `from` is the page that made it. */
  readonly requests: { id: string; from: string; request: Request; response?: Response }[] = [];
  /** What the agent last saw, and which page that was. */
  seen: { page: JSHandle; lines: string[]; at: string } | undefined;
  /** Hides random-looking text, because a new secret is on show. */
  isPrivate = false;
  /** What the page kept for itself when it was last saved. */
  storage: Record<string, string> | undefined;
  /** A tab that this one opened, and that nobody looked at yet. */
  opened: Tab | undefined;
  /** The page asked for a file since the last time that someone did something there. */
  wantsFile = false;
  /** The address we already said "you have a login for this" about. */
  hinted: string | undefined;
  readonly #name: string;
  readonly #secrets: Secrets;
  #status: number | undefined;
  /** The one before, for when what comes is not a page. */
  #before: number | undefined;
  /** The last one that it told us. */
  #title = '';

  constructor({ name, id, page, secrets, nextRequest, early = [] }: Options) {
    this.#name = name;
    this.id = id;
    this.page = page;
    this.#secrets = secrets;
    const { notices, requests } = this;
    this.loading = new Loading(page, (news) => notices.push(news));
    this.device = PasskeyDevice.plugIn(page.context(), page);
    // It is only missed when a passkey is needed, and then the error comes up again.
    this.device.catch(() => {});

    page.on('crash', () => notices.push('The page crashed. Go to an address to start again.'));
    // Chromium would open a box to pick one from, that nobody sees here.
    page.on('filechooser', () => {
      this.wantsFile = true;
    });
    page.on('dialog', async (dialog) => {
      const kind = dialog.type();
      const box = kind === 'alert' ? 'an alert' : `a ${kind}`;
      notices.push(`The page showed ${box} and it was dismissed: ${dialog.message()}`);
      await dialog.dismiss().catch(() => {});
    });
    const isPage = (request: Request) =>
      request.isNavigationRequest() && frameOf(request) === page.mainFrame();
    const asked = (request: Request) => {
      const from = request.isNavigationRequest() ? request.url() : page.url();
      requests.push({ id: `r${nextRequest()}`, from, request });
      if (requests.length > MOST_REQUESTS) requests.shift();
    };
    const answered = (response: Response) => {
      const request = response.request();
      const made = requests.find((item) => item.request === request);
      if (made) made.response = response;
      if (!isPage(request)) return;
      if (!request.redirectedFrom()) this.#before = this.#status;
      this.#status = response.status();
    };
    page.on('request', asked);
    page.on('response', answered);
    for (const request of early) {
      asked(request);
      request.response().then(
        (response) => response && answered(response),
        () => {},
      );
    }
    page.on('requestfailed', (request) => {
      // Like when a file came of it. The page from before is still there then.
      if (isPage(request)) this.#status = this.#before;
    });
  }

  /** Waits until its page can be asked something. */
  async ready(): Promise<void> {
    this.#check();
    await this.loading.arrive();
    await this.loading.wake();
  }

  #check(): void {
    if (this.page.isClosed()) throw noTab(this.id);
  }

  async info(): Promise<TabInfo> {
    this.#check();
    // One tab that is busy with itself should not hold up a list of all of them.
    this.#title = await soon(
      this.page.title().catch(() => ''),
      FRAME_MS,
      this.#title,
    );
    return {
      tab: this.id,
      url: this.quietAddress(),
      title: this.quiet(hideTokens(this.#title)),
      ...(this.#status !== undefined && { status: this.#status }),
    };
  }

  async visit(address: string): Promise<void> {
    const { page } = this;
    const isPage = await this.#load((how) => page.goto(address, how));
    if (isPage && placeOf(address) !== placeOf(page.url())) {
      this.notices.push(`You asked for ${hideTokens(address)}, but the site sent you here.`);
    }
  }

  /** The same page once more. */
  async again(): Promise<void> {
    if (this.isAnswer) {
      throw new MatchaError(
        'NOT_SUPPORTED',
        `${this.id} shows the answer to a form, and loading it again would send that twice.`,
        { next: `look ${this.id}` },
      );
    }
    await this.#load((how) => this.page.reload(how));
  }

  /** What it shows is the answer to something that was sent. Asking for it again would send it again. */
  get isAnswer(): boolean {
    const page = this.page.mainFrame();
    const last = this.requests.findLast(
      ({ request }) => request.isNavigationRequest() && frameOf(request) === page,
    );
    return (last?.request.method() ?? 'GET') !== 'GET';
  }

  /** Says if a page came, and not a file. */
  async #load(
    work: (how: { waitUntil: 'domcontentloaded'; timeout: number }) => Promise<unknown>,
  ): Promise<boolean> {
    await this.loading.leave();
    await this.loading.watch();
    // Sent back to the same sign-in page? Then the hint is news again.
    this.hinted = undefined;
    await this.device.catch(() => {});
    let isPage = true;
    try {
      await work({ waitUntil: 'domcontentloaded', timeout: LOAD_MS });
    } catch (error) {
      // The tab stays where it was, and has the file.
      isPage = !isDownload(error);
      if (isPage) {
        throw new MatchaError('SITE_CHANGED', `The page did not load. ${firstLine(error)}`);
      }
    }
    await this.settle();
    return isPage;
  }

  async back(): Promise<void> {
    await this.loading.leave();
    await this.loading.watch();
    await this.page.goBack({ waitUntil: 'domcontentloaded', timeout: LOAD_MS });
    await this.settle();
  }

  async look(): Promise<Look> {
    const { page, loading } = this;
    await this.ready();
    await page.waitForLoadState('domcontentloaded', { timeout: LOAD_MS }).catch(() => {});
    let lines: string[];
    let info: TabInfo;
    let times = 0;
    do {
      if (loading.movedOn) {
        await this.settle();
        await loading.arrive(0);
      }
      lines = await this.remember();
      info = await this.info();
      // It can go on to another page meanwhile, and that one counts. Some never stop doing that.
    } while (loading.movedOn && ++times < 3);
    await this.#secrets.hint(this);
    return {
      ...info,
      lines: lines.map(this.quiet),
      hidden: [],
      notices: [
        ...(isBotCheck(await page.title().catch(() => '')) ? [BOT_CHECK] : []),
        ...(await this.#saysMore()),
        ...this.news(),
      ],
    };
  }

  /** What nobody could know from the text: that this is a file, or that there is a chart. */
  async #saysMore(): Promise<string[]> {
    const say = (command: string) => `matcha ${commandIn(this.#name, command)}`;
    const file = await fileIn(this.page);
    if (file && !file.hasText) {
      const [save, see] = [say(`download ${this.id}`), say(`screenshot ${this.id}`)];
      return [
        `This tab shows a file (${file.kind}), and not a page. To save it: ${save}. To see it: ${see}`,
      ];
    }
    const count = await countDrawings(this.page);
    if (count === 0) return [];
    const see = say(`screenshot ${this.id} d1`);
    return [
      count === 1
        ? `There is a drawing here, like a chart or a map. Its text says little. To see it: ${see}`
        : `There are ${count} drawings here, like charts or maps. Their text says little. To see the first: ${see}`,
    ];
  }

  async wait(text: string, ms: number): Promise<TabInfo & { found: boolean }> {
    const deadline = Date.now() + ms;
    const wanted = text.toLowerCase();
    for (;;) {
      await this.loading.wake();
      const read = this.loading.isAway ? [] : await this.#read().catch(() => []);
      // Hide first. Otherwise "found" would let someone guess a secret letter by letter.
      const { value } = hide(read, await this.#secrets.toHide());
      const lines = value.map(this.quiet);
      const found = lines.some((line) => line.toLowerCase().includes(wanted));
      if (found || Date.now() >= deadline) return { ...(await this.info()), found };
      await sleep(Math.min(300, Math.max(0, deadline - Date.now())));
    }
  }

  /** Finds something by its name, and waits this long for it to show up. `pick` is for open lists. */
  async find(
    name: string,
    use: Use | 'pick',
    ms: number,
    { not = [], inside }: Scope = {},
  ): Promise<Target> {
    await this.ready();
    for (const end = Date.now() + ms; ; await sleep(100)) {
      // Hide first. Otherwise a name that is found would tell what a secret is.
      const outline = await outlineOf(this.page).catch(() => '');
      const { value } = hide(outline, await this.#secrets.toHide());
      const page = this.quiet(value);
      let found = findNamed(page, name, use, { not, inside });
      if ('many' in found) {
        const { refs } = found;
        const things = refs.map((ref) => this.page.locator(`aria-ref=${ref}`));
        const isBehind = await behindBox(this.page, things);
        const behind = refs.filter((_, at) => isBehind[at]);
        if (behind.length < refs.length) {
          found = findNamed(page, name, use, { not: [...not, ...behind], inside });
        }
      }
      if ('ref' in found) {
        // It came after the last look, and only what was seen can be compared and learned.
        if (!this.seen?.lines.some((line) => line.includes(`[${found.ref}]`))) {
          await this.remember();
        }
        return { ...found, is: await (await this.thing(found.ref)).evaluate(kindOfThing) };
      }
      if ('many' in found) return found;
      const isStill = (await this.loading.idleFor()) > STILL_MS;
      if (isStill || Date.now() >= end) return { ...found, ...(isStill && { isStill }) };
    }
  }

  /** Reads the page, and keeps it to compare with later. */
  async remember(): Promise<string[]> {
    const open = () => this.page.evaluateHandle(() => globalThis);
    // The first one can go away right then. The next one is there after that.
    const page = await open().catch(open);
    const [files] = await Promise.all([
      shownFields(this.page),
      this.#secrets.rememberPasswords(this.page),
    ]);
    const lines = await this.#read(files);
    // Again: a password may have been filled in while we were reading.
    await this.#secrets.rememberPasswords(this.page);
    await this.seen?.page.dispose().catch(() => {});
    this.seen = { page, lines, at: placeOf(this.page.url()) };
    return lines;
  }

  async #read(files: Extra[] = []): Promise<string[]> {
    const outline = withExtras(await outlineOf(this.page), 'button', files, { isWhole: true });
    // Often it is at the very end, and a long page is cut before that.
    const first = await openBox(this.page, boxesIn(outline));
    return tidy(hideTokens(outline), this.page.url(), { first });
  }

  /** True while the page we looked at has not been replaced by another. */
  async isSame(): Promise<boolean> {
    if (!this.seen) return false;
    return this.page.evaluate((window) => window === globalThis, this.seen.page).catch(() => false);
  }

  /** What a ref points at. */
  async thing(ref: string): Promise<Locator> {
    if (!/^(f\d+)?e\d+$/.test(ref)) throw new MatchaError('BAD_INPUT', 'A ref looks like e3.');
    const found = this.page.locator(`aria-ref=${ref}`);
    if ((await found.count().catch(() => 0)) !== 1) throw stale(ref);
    return found;
  }

  /** The same, and it stays that one thing when the page changes. */
  async hold(ref: string): Promise<ElementHandle> {
    const handle = await (await this.thing(ref)).elementHandle({ timeout: ACT_MS });
    if (!handle) throw stale(ref);
    return handle;
  }

  /** The page itself, or the one inside it that a ref like f1e3 is in. */
  async frameOf(ref: string | undefined): Promise<Frame> {
    if (!ref?.startsWith('f')) return this.page.mainFrame();
    return (await (await this.hold(ref)).ownerFrame()) ?? this.page.mainFrame();
  }

  /** Gives the page time to finish. When that is not enough, the agent hears it. */
  async settle(isPatient = false): Promise<void> {
    const still = 'The page was still loading, so there may be more. Look again in a moment.';
    const isQuiet = await this.loading.settle(SETTLE_MS, { isPatient });
    if (!isQuiet && !this.loading.isAway && !this.notices.includes(still)) this.notices.push(still);
  }

  /** While a new secret is on show, nothing leaves that can not be looked through. */
  checkNotPrivate(what: string): void {
    if (!this.isPrivate) return;
    throw new MatchaError(
      'NOT_ALLOWED',
      `A new secret is on show in ${this.id}, and it would be in the ${what} too. Save the secret first.`,
      { next: `secret save ${this.id} <ref> <name>` },
    );
  }

  /** What a tab may say. While a new secret is on show, nothing that looks like one gets out. */
  readonly quiet = (text: string) => (this.isPrivate ? hideRandom(text) : text);

  /** In an address every part counts by itself, or all of it would look like one long key. */
  quietAddress(url = this.page.url()): string {
    return hideTokens(url).replace(/[^/?#&=]+/g, this.quiet);
  }

  /** What happened since the last time. Pages write a part of it, so each is only one line. */
  news(): string[] {
    return this.notices.splice(0).map((one) => this.quiet(one.replaceAll(/\s+/g, ' ').trim()));
  }

  /** Takes something back that is not news any more. */
  unsay(notice: string): void {
    const at = this.notices.indexOf(notice);
    if (at >= 0) this.notices.splice(at, 1);
  }

  /** Errors say what is on the page too. */
  async quietly<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (!this.isPrivate || !(error instanceof MatchaError)) throw error;
      const { code, message, next, cause } = error;
      throw new MatchaError(code, hideRandom(message), { next, cause });
    }
  }

  async html(ref: string): Promise<{ inside: string[]; html: string }> {
    await this.ready();
    await this.#secrets.rememberPasswords(this.page);
    const found = await (await this.thing(ref)).evaluate((element) => {
      const inside: string[] = [];
      for (let at = element.parentElement; at; at = at.parentElement) {
        const names = [at.id && `#${at.id}`, ...[...at.classList].map((name) => `.${name}`)];
        inside.unshift(at.localName + names.join(''));
      }
      return { inside, html: element.outerHTML };
    });
    return { ...found, html: this.quiet(found.html) };
  }

  network(): RequestInfo[] {
    return this.requests.map(({ id, request, response }) => ({
      request: id,
      method: request.method(),
      url: this.quietAddress(request.url()),
      type: request.resourceType(),
      status: response?.status() ?? 0,
    }));
  }

  /** What the site answered. */
  async body(id: string): Promise<string> {
    const found = this.requests.find((item) => item.id === id);
    if (!found) {
      throw new MatchaError('NOT_FOUND', `There is no request ${id}.`, {
        next: `network ${this.id}`,
      });
    }
    const type = found.response?.headers()['content-type'] ?? '';
    if (found.response && !/json|text|javascript|xml/.test(type)) {
      throw new MatchaError('NOT_SUPPORTED', `${id} is not text. It is ${type || 'unnamed'}.`);
    }
    const body = await found.response?.text().catch(() => undefined);
    if (body === undefined) {
      throw new MatchaError(
        'NOT_FOUND',
        `The answer to ${id} is gone, because its page is closed. Go there again, then use the newest request.`,
        { next: `go ${this.id} ${this.quietAddress(found.from)}` },
      );
    }
    await this.#secrets.rememberPasswords(this.page);
    return this.quiet(hideTokens(body));
  }
}

export const opens = (tab: string) => `A new tab opened: ${tab}`;

const stale = (ref: string) =>
  new MatchaError('REF_STALE', `${ref} is not on the page any more. Look at the tab again.`);

/** Going to the address of a file does not lead anywhere, and that is how Playwright says so. */
export const isDownload = (error: unknown) => /Download is starting/.test(String(error));

/** An address without what sites like to add or drop. */
export function placeOf(address: string): string {
  const { host, pathname } = new URL(address);
  return host.replace(/^www\./, '') + pathname.replace(/\/$/, '');
}

/** Playwright's errors carry long logs with page content. The first line is enough. */
export const firstLine = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? '';

/** Runs inside the page. */
function kindOfThing(element: Element): Kind {
  if (element.matches('select')) return 'list';
  if (element.matches('input[type=checkbox], input[type=radio]')) {
    return (element as HTMLInputElement).checked ? 'on' : 'off';
  }
  // Where several can be picked, pressing one again takes it away.
  const isOneOfMany = element.closest('[role=option]')?.closest('[aria-multiselectable=true]');
  const checked = element.getAttribute(isOneOfMany ? 'aria-selected' : 'aria-checked');
  if (checked !== null) return checked === 'true' ? 'on' : 'off';
  const isField = element.matches('input:not([readonly]), textarea:not([readonly])');
  if (isField || (element as HTMLElement).isContentEditable) return 'field';
  return element.matches('[aria-haspopup]:not([aria-haspopup=false]), [aria-expanded]')
    ? 'menu'
    : 'button';
}
