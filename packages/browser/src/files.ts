/// <reference lib="dom" />
// Some functions in this file run inside the page.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { type Change, type Downloaded, hide, isRef, refsIn } from '@matcha/core';
import { commandIn, type ForPage, MatchaError, MOST_BYTES, sameSite } from '@matcha/protocol';
import type { BrowserContext, CDPSession, Download, Page, Request } from 'playwright-core';
import type { Acting } from './acting.ts';
import { ACT_MS } from './hands.ts';
import { fileIn, frameOf, linesTo, soon } from './loading.ts';
import type { Secrets } from './secrets.ts';
import { LOAD_MS, STILL_MS, type Tab } from './tab.ts';
import { fieldFor } from './uploading.ts';

/** Nobody takes this many at once. A page that goes on giving should not fill the disk. */
const MOST_WAITING = 20;
/** How long a file may take, when nobody says. */
const USUAL_MS = 60_000;
/** Some pages are never quiet, so for how long they are busy says nothing about a file. */
const BUSY_MS = 10_000;
/** Some buttons give several files, one right after the other. */
const MORE_MS = 300;
/** How soon a file comes that is all here already. */
const SOON_MS = 5_000;
/** Of a file, in bytes. No system takes longer ones. */
const LONGEST_NAME = 250;
const MB = 1_000_000;
/** New keys come in small files. */
const MOST_READ = 5 * MB;

interface Options {
  /** What the agent calls this environment. */
  name: string;
  context: BrowserContext;
  /** Where files wait, in both directions. */
  folder: string;
  tabs: () => Iterable<Tab>;
  close: (tab: Tab) => Promise<void>;
  acting: Acting;
  secrets: Secrets;
}

interface How {
  /** What to press for the files. */
  ref?: string | undefined;
  /** The name of what is pressed after that. */
  next?: string | undefined;
  /** Wait this long, also when nothing happens on the page. */
  ms?: number | undefined;
  /** In bytes, for all of them together. */
  most: number;
}

interface Patience {
  /** Someone knows better how long it takes. */
  ms: number | undefined;
  until: number;
  /** The page did nothing before this, so what it is busy with now is the file. */
  wasStill?: boolean;
}

/** A file that a page gave, and that nobody has taken yet. */
interface Given {
  tab: Tab;
  download: Download;
  /** What its tab says about it until then. */
  notice: string;
}

/** Files on their way from a page to the agent, and the other way round. */
export class Files {
  readonly #options: Options;
  #waiting: Given[] = [];
  /** New tabs that nobody can see yet, because their site has not answered. */
  readonly #opening = new Set<Request>();
  /** Folders with files for a page. It reads them when it wants to, also much later. */
  readonly #forPages = new Map<Tab, string[]>();

  constructor(options: Options) {
    this.#options = options;
    const { context } = options;
    context.on('download', (download) => this.#arrive(download));
    context.on('request', (request) => {
      if (request.isNavigationRequest() && !frameOf(request)) this.#opening.add(request);
    });
    context.on('response', (response) => this.#opening.delete(response.request()));
    context.on('requestfailed', (request) => this.#opening.delete(request));
    // Without this, one that is too big is only thrown away when all of it is here.
    this.#stopBigOnes().catch(() => {});
  }

  /** Only Chromium knows how much of a file is here while it comes in. */
  async #stopBigOnes(): Promise<void> {
    const { context, folder } = this.#options;
    const line = await context.browser()?.newBrowserCDPSession();
    line?.on('Browser.downloadProgress', ({ guid, receivedBytes, totalBytes, state }) => {
      if (state !== 'inProgress' || Math.max(receivedBytes, totalBytes) <= MOST_BYTES) return;
      line.send('Browser.cancelDownload', { guid }).catch(() => {});
    });
    await line?.send('Browser.setDownloadBehavior', {
      behavior: 'allowAndName',
      downloadPath: folder,
      eventsEnabled: true,
    });
  }

  #arrive(download: Download): void {
    const tab = [...this.#options.tabs()].find(({ page }) => page === download.page());
    // The pages that Matcha reads by itself have nobody to give it to.
    if (!tab) {
      discard(download);
      return;
    }
    this.#waiting.push(this.#keepFor(tab, download));
    if (this.#waiting.length > MOST_WAITING) this.#drop(this.#waiting.slice(0, 1));
  }

  #keepFor(tab: Tab, download: Download): Given {
    const name = download.suggestedFilename();
    const notice = `The page gave a file: ${name}. To save it: ${this.#say(`download ${tab.id}`)}`;
    tab.notices.push(notice);
    return { tab, download, notice };
  }

  /** The ones of this tab that wait. */
  #of = (tab: Tab) => this.#waiting.filter((one) => one.tab === tab);

  #forget(these: Given[]): void {
    this.#waiting = this.#waiting.filter((one) => !these.includes(one));
    for (const { tab, notice } of these) tab.unsay(notice);
  }

  #drop(these: Given[]): void {
    this.#forget(these);
    for (const { download } of these) discard(download);
  }

  /** What is in a tab that goes away moves to the one that opened it, if there is one. */
  leave(tab: Tab, to?: Tab): void {
    const its = this.#of(tab);
    if (to && !to.page.isClosed()) {
      this.#forget(its);
      this.#waiting.push(...its.map(({ download }) => this.#keepFor(to, download)));
    } else this.#drop(its);
    for (const folder of this.#forPages.get(tab) ?? []) {
      rm(folder, { recursive: true, force: true }).catch(() => {});
    }
    this.#forPages.delete(tab);
  }

  /** Gives files to a page. `place` is a ref or a name. */
  async give(tab: Tab, place: string, files: ForPage[]): Promise<Change> {
    const { acting, secrets } = this.#options;
    await tab.ready();
    tab.trail.end();
    const changed = await acting.watch(tab, isRef(place) ? place : undefined);
    const names = files.map(({ name }) => plainName(name));
    const field = await fieldFor(tab, place, names, {
      press: (ref) => acting.press(tab, ref),
      hide: async (all) => secrets.quiet(hide(all, await secrets.toHide()).value),
    });
    await field.setInputFiles(await this.#write(tab, files), { timeout: ACT_MS });
    await tab.loading.gotFile();
    // Many pages send it off right away, and only then say something about it.
    return changed({ isPatient: true });
  }

  /** Puts files where Chromium can read them. */
  async #write(tab: Tab, files: ForPage[]): Promise<string[]> {
    const folder = join(this.#options.folder, randomUUID());
    this.#forPages.set(tab, [...(this.#forPages.get(tab) ?? []), folder]);
    return Promise.all(
      files.map(async ({ name, data }, at) => {
        // Two can have the same name, so each has a folder for itself.
        const own = join(folder, String(at));
        await mkdir(own, { recursive: true, mode: 0o700 });
        const path = join(own, plainName(name));
        await writeFile(path, Buffer.from(data, 'base64'), { mode: 0o600 });
        return path;
      }),
    );
  }

  /** The files that a tab has, or that come when something in it is pressed. */
  async take(tab: Tab, how: How): Promise<Downloaded> {
    await tab.ready();
    const until = Date.now() + (how.ms ?? USUAL_MS);
    return how.ref === undefined
      ? this.#takeKept(tab, how, until)
      : this.#takePressed(tab, how.ref, how, until);
  }

  /** The file at an address. If that is a page, it stays open. */
  async get(tab: Tab, address: string, how: How): Promise<Downloaded> {
    const until = Date.now() + (how.ms ?? USUAL_MS);
    await this.#asFiles(tab.page, () => tab.visit(address));
    const { status = 200 } = await tab.info();
    // Some pages say "Your download starts in a moment". One that says no is not one of them.
    if (status < 400) {
      await this.#watch(tab, () => this.#of(tab).length > 0 || undefined, { until, ms: how.ms });
    }
    if (this.#of(tab).length > 0) {
      const done = await this.#collect(this.#of(tab), how.most, until);
      if (!done.next) await this.#options.close(tab);
      return done;
    }
    const look = { ...(await tab.look()), added: [], gone: [], now: [] };
    const problem =
      (look.status ?? 200) < 400
        ? `That is a page, not a file. It is open in ${tab.id}.`
        : `The site answered ${look.status}, and gave no file. What it shows is open in ${tab.id}.`;
    return { files: [], problems: [{ name: address, problem }], look, notices: [] };
  }

  async #takeKept(tab: Tab, { ms, most }: How, until: number): Promise<Downloaded> {
    const isThere = () => (this.#of(tab).length > 0 ? true : this.#shown(tab));
    await this.#watch(tab, isThere, { until, ms });
    const given = this.#of(tab);
    if (given.length > 0) return this.#collect(given, most, until);
    throw new MatchaError(
      'NOT_FOUND',
      `${tab.id} has no file. Say what to press for one: ${this.#say(`download ${tab.id} <ref>`)}. If the site is still making it: ${this.#say(`download ${tab.id} --seconds 60`)}`,
      { next: `look ${tab.id} --actions` },
    );
  }

  async #takePressed(tab: Tab, ref: string, how: How, until: number): Promise<Downloaded> {
    const { acting } = this.#options;
    const { next, ms, most } = how;
    const before = this.#of(tab);
    const fresh = () => this.#of(tab).filter((one) => !before.includes(one));
    const isReady = async () =>
      next !== undefined && !tab.loading.isAway && 'ref' in (await tab.find(next, 'click', 0));
    const wasReady = await isReady();
    /** Only now the next one can be pressed, so this opened the list that it is in. */
    let isStep = false;
    /** What the site answered, when it had a page and no file. */
    let status: number | undefined;
    const isThere = async () => {
      if (fresh().length > 0) return true;
      isStep = !wasReady && (await isReady());
      return isStep || (status ? false : this.#shown(tab, true));
    };
    tab.trail.end();
    const wasStill = (await tab.loading.idleFor()) > STILL_MS;
    const changed = await acting.watch(tab, ref);
    const { isLink, putBack } = await openHere(tab, ref);
    let isPage = false;
    const press = async () => {
      await acting.press(tab, ref);
      isPage = (await this.#watch(tab, isThere, { until, ms, wasStill })) === false;
    };
    try {
      await this.#asFiles(tab.page, press, (answer) => {
        status = answer;
      });
    } finally {
      await putBack();
    }
    for (let count = 0; !isLink && fresh().length > count; await sleep(MORE_MS)) {
      count = fresh().length;
    }
    if (fresh().length > 0) return this.#collect(fresh(), most, until);
    if (isStep) return { files: [], problems: [], notices: tab.news() };
    const none = (problem: string) => ({ files: [], problems: [{ name: ref, problem }] });
    // The tab is still where it was, so there is nothing new to see.
    if (status !== undefined) {
      const problem =
        status < 400
          ? `That leads to a page, not to a file. To go there: ${this.#say(`click ${tab.id} ${ref}`)}`
          : `The site answered ${status} for that, and gave no file.`;
      return { ...none(problem), notices: tab.news() };
    }
    const look = await changed({ isQuick: true });
    if (isPage) return { ...none('That opened a page, and gave no file.'), look, notices: [] };
    const isShut = look.gone.length > 0 && look.added.length === 0;
    // The list was open already, and this closed it. Pressing the same thing opens it again.
    if (wasReady && isShut && !(await isReady())) return this.#takePressed(tab, ref, how, until);
    const wait = `If the site is still making one, wait for it: ${this.#say(`download ${tab.id} --seconds 60`)}`;
    const [first] = refsIn(look.added);
    const problem = first
      ? `No file came of that, but there is more to press now. Press what gives it, like: ${this.#say(`download ${tab.id} ${first}`)}. ${wait}`
      : `No file came of that. ${wait}`;
    return { ...none(problem), look, notices: [] };
  }

  /** Looks again and again, until there is an answer or nothing more will come. */
  async #watch(
    tab: Tab,
    answer: () => boolean | undefined | Promise<boolean | undefined>,
    { ms, until, wasStill = false }: Patience,
  ): Promise<boolean | undefined> {
    const { page, loading } = tab;
    const left = () => Math.max(0, until - Date.now());
    const [busy, enough] = [Date.now() + BUSY_MS, wasStill ? until : Date.now() + BUSY_MS];
    for (;;) {
      const found = await answer();
      if (found !== undefined || page.isClosed() || left() === 0) return found;
      const isAway = loading.isAway || tab.opened?.loading.isAway || this.#opening.size > 0;
      if (ms === undefined && !isAway) {
        const idle = await soon(loading.idleFor(), left(), 0);
        const isStill = idle > STILL_MS && (Date.now() > busy || !(await isEmpty(tab.opened)));
        if (isStill || Date.now() > enough) return undefined;
      }
      await sleep(50);
    }
  }

  /**
   * Many sites show a file, and don't give it: in the same tab, or in a new one. Then this gets it
   * from there. False means that there is a page, and no file.
   */
  async #shown(tab: Tab, wasPressed = false): Promise<boolean | undefined> {
    const { opened, page, loading } = tab;
    const none = wasPressed ? false : undefined;
    if (opened && !opened.page.isClosed()) {
      if (this.#of(opened).length === 0) {
        // Some open an empty tab, and only then ask the site for what goes in there.
        if (opened.loading.isAway || opened.page.url() === 'about:blank') return undefined;
        if (!(await fileIn(opened.page))) return none;
        if (!(await this.#getShown(opened))) return none;
      }
      this.leave(opened, tab);
      await opened.page.close().catch(() => {});
      return true;
    }
    if (loading.isAway || (wasPressed && (await tab.isSame()))) return undefined;
    return (await fileIn(page)) ? this.#getShown(tab) : none;
  }

  async #getShown({ id, page, isAnswer }: Tab): Promise<boolean> {
    if (isAnswer) {
      throw new MatchaError(
        'NOT_SUPPORTED',
        `${id} shows a file that was the answer to a form, and asking for it again would send that twice. Go back, and press the button with: ${this.#say(`download ${id} <ref>`)}`,
        { next: `back ${id}` },
      );
    }
    const came = page.waitForEvent('download', { timeout: LOAD_MS }).then(
      () => true,
      () => false,
    );
    const address = page.url();
    if (/^https?:/.test(address)) {
      // Asks the site once more. The tab still shows it after that.
      await this.#asFiles(page, () => page.goto(address, { timeout: LOAD_MS }).catch(() => {}));
    } else {
      await page.evaluate(() => {
        const link = document.createElement('a');
        link.href = location.href;
        link.download = 'file';
        link.click();
      });
    }
    return soon(came, SOON_MS, false);
  }

  /** Reads those that are all here by then. The others stay for the next command. */
  async #collect(given: Given[], most: number, until: number): Promise<Downloaded> {
    const done: Downloaded = { files: [], problems: [], notices: [] };
    const biggest = `${MOST_BYTES / MB} MB`;
    let left = most;
    for (const one of given) {
      const { tab, download } = one;
      const name = download.suggestedFilename();
      const say = (problem: string) => done.problems.push({ name, problem });
      tab.unsay(one.notice);
      const why = await soon(download.failure(), Math.max(0, until - Date.now()), 'late');
      const path = why ? undefined : await download.path().catch(() => undefined);
      const size = path ? (await stat(path)).size : 0;
      if (why === 'late' || (size > left && size <= MOST_BYTES)) {
        if (why === 'late') say(`${name} is still on its way.`);
        else say(`One command carries up to ${biggest}, so ${name} is for the next one.`);
        done.next = `download ${tab.id}`;
        continue;
      }
      if (path && size <= MOST_BYTES) {
        const data = await readFile(path);
        await this.#findSecrets(one, data);
        done.files.push({ name, data: data.toString('base64'), size, hidden: [] });
        left -= size;
      } else if (path || why === 'canceled') {
        say(`${name} is too big. Matcha carries files up to ${biggest}.`);
      } else say(`${name} did not arrive whole: ${why ?? 'it is gone'}.`);
      this.#drop([one]);
    }
    return done;
  }

  /** Sites give new keys as a file too, like a credentials.csv. */
  async #findSecrets({ tab, download }: Given, data: Buffer): Promise<void> {
    if (data.length > MOST_READ || data.includes(0)) return;
    // It belongs to the page that gave it. Without a page, or when that made it, there is one address.
    const urls = [tab.page.url(), download.url()].filter((url) => /^https?:/.test(url));
    const [page = '', from = page] = urls.map((url) => new URL(url).host);
    const isOwn = page !== '' && sameSite(from, page);
    const text = data.toString('utf8');
    await this.#options.secrets.numberInFile(text, isOwn ? urls.slice(0, 1) : []);
  }

  /**
   * While `work` runs, what the site sends becomes a file, unless it is a web page. With `led` the
   * tab does not go to a page either: that only hears what the site answered.
   */
  async #asFiles(
    page: Page,
    work: () => Promise<unknown>,
    led?: (status: number) => void,
  ): Promise<void> {
    const lines = (await linesTo(page)).map(({ line }) => line);
    const [first] = lines;
    const main = (await first?.send('Page.getFrameTree'))?.frameTree.frame.id;
    await Promise.all(
      lines.map(async (line) => {
        line.on('Fetch.requestPaused', (answer) => {
          const { requestId, frameId } = answer;
          sort(line, answer, frameId === main ? led : undefined)
            .catch(() => line.send('Fetch.continueRequest', { requestId }))
            .catch(() => {});
        });
        await line
          .send('Fetch.enable', {
            patterns: [{ resourceType: 'Document', requestStage: 'Response' }],
          })
          .catch(() => {});
      }),
    );
    try {
      await work();
    } finally {
      await Promise.all(lines.map((line) => line.detach().catch(() => {})));
    }
  }

  #say = (command: string) => `matcha ${commandIn(this.#options.name, command)}`;
}

/** Nobody opens a tab to leave it empty: what goes in there still has to come. */
async function isEmpty(tab: Tab | undefined): Promise<boolean> {
  if (!tab || tab.page.isClosed() || tab.page.url() !== 'about:blank') return false;
  const hasSome = tab.page.evaluate(() => document.body?.hasChildNodes() ?? false);
  return !(await hasSome.catch(() => true));
}

/** What a site sent, while Chromium waits to hear what to do with it. */
interface Answer {
  requestId: string;
  request: { method: string };
  responseStatusCode?: number;
  responseHeaders?: { name: string; value: string }[];
}

/** A page stays a page, and everything else that would show in a tab becomes a file. */
async function sort(
  line: CDPSession,
  { requestId, request, responseStatusCode: status = 0, responseHeaders = [] }: Answer,
  led: ((status: number) => void) | undefined,
): Promise<void> {
  const isCalled = (name: string) => (one: { name: string }) => one.name.toLowerCase() === name;
  const said = (name: string) => responseHeaders.find(isCalled(name))?.value.trim() ?? '';
  const [type, given] = [said('content-type'), said('content-disposition')];
  const isPage = status >= 400 || /^(text\/html|application\/xhtml\+xml)/i.test(type);
  const isOnItsWay = status < 200 || (status >= 300 && status < 400);
  if (!isPage && !isOnItsWay && type && !/^attachment/i.test(given)) {
    // What comes after the first word can be its name.
    const value = `attachment${given.replace(/^[^;]*/, '')}`;
    const isOther = (one: { name: string }) => !isCalled('content-disposition')(one);
    await line.send('Fetch.continueResponse', {
      requestId,
      responseCode: status,
      responseHeaders: [...responseHeaders.filter(isOther), { name: 'content-disposition', value }],
    });
  } else if (isPage && !isOnItsWay && led && request.method === 'GET') {
    led(status);
    await line.send('Fetch.failRequest', { requestId, errorReason: 'Aborted' });
  } else await line.send('Fetch.continueRequest', { requestId });
}

/**
 * Makes what opens a new tab open in this one, where its answer can become a file. A plain link never
 * gives more than one.
 */
async function openHere(tab: Tab, ref: string) {
  const thing = await tab.thing(ref);
  const frames = tab.page.frames().map((frame) => frame.name());
  const undo = await thing.evaluateHandle((element, frames) => {
    const undo: (() => void)[] = [];
    /** Many pages say this once for all of their links. */
    const base = document.querySelector('base[target]')?.getAttribute('target') ?? '';
    const isNew = (target: string) =>
      target !== '' &&
      !['_self', '_top', '_parent'].includes(target.toLowerCase()) &&
      !frames.includes(target);
    const aim = (one: Element, name: string, usual: string) => {
      const old = one.getAttribute(name);
      if (!isNew(old ?? usual)) return;
      one.setAttribute(name, '_self');
      undo.push(() => (old === null ? one.removeAttribute(name) : one.setAttribute(name, old)));
    };
    const link = element.closest('a[href], area[href]') ?? element.querySelector('a[href]');
    const button = element.closest<HTMLButtonElement>('button, input');
    if (link) aim(link, 'target', base);
    else if (button?.hasAttribute('formtarget')) aim(button, 'formtarget', '');
    else if (button?.form) aim(button.form, 'target', base);
    return undo;
  }, frames);
  const isLink = await thing.evaluate((element) => {
    const to = element.closest('a[href]')?.getAttribute('href') ?? '';
    return !/^(#|javascript:|$)/i.test(to.trim());
  });
  const putBack = async () => {
    await undo.evaluate((all) => all.map((one) => one())).catch(() => {});
    await undo.dispose().catch(() => {});
  };
  return { isLink, putBack };
}

/** Only a name, so that it can't lead to another folder. What it ends with matters most. */
function plainName(name: string): string {
  let plain = (name.split(/[\\/]/).at(-1) ?? '').replaceAll(/\p{Cc}/gu, '').trim();
  while (Buffer.byteLength(plain) > LONGEST_NAME) plain = plain.slice(1);
  return /^\.*$/.test(plain) ? 'file' : plain;
}

/** Stops it if it is still on its way, and takes it off the disk. */
function discard(download: Download): void {
  download
    .cancel()
    .then(() => download.delete())
    .catch(() => {});
}
