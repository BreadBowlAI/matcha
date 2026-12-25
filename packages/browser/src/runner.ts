import { setTimeout as sleep } from 'node:timers/promises';
import {
  type Change,
  type CodeSeed,
  codeAt,
  compare,
  type Hand,
  hide,
  hideRandom,
  hideTokens,
  type Look,
  type Picture,
  type Runner,
  readSeed,
  type Secret,
  SHORTEST_SECRET,
  type SignedIn,
  secretInfo,
  type ToHide,
  tidy,
  turnAt,
  type WebAnswer,
  type WebRequest,
} from '@matcha/core';
import { askApi, checkAddress } from '@matcha/courier';
import {
  type Action,
  commandIn,
  type EnvInfo,
  finishAddress,
  MatchaError,
  type RequestInfo,
  type SecretInfo,
  siteCovers,
  siteOf,
  type TabInfo,
} from '@matcha/protocol';
import {
  addressFor,
  type Fetched,
  fillText,
  type PagesResult,
  readPages,
  type Sheet,
  type Step,
  type Way,
} from '@matcha/shortcuts';
import type {
  BrowserContext,
  ElementHandle,
  JSHandle,
  Locator,
  Page,
  Request,
  Response,
} from 'playwright-core';
import { type AskedField, findAsked } from './fields.ts';
import { Loading } from './loading.ts';
import { PasskeyDevice, type Touched } from './passkeys.ts';
import {
  countState,
  isPartOf,
  newSession,
  openBlank,
  readSession,
  type Session,
  takeState,
  writeSession,
} from './session.ts';
import { type Progress, signIn } from './signing-in.ts';

const ACT_MS = 5_000;
const LOAD_MS = 20_000;
/** The longest we watch a page after an action before saying what changed. */
const SETTLE_MS = 3_000;
/** Longer in a shortcut: nobody is looking, so old rows would pass for the answer. */
const SHORTCUT_SETTLE_MS = 10_000;
const BIGGEST_BODY = 10_000_000;
const MOST_REQUESTS = 300;
/** How long a page may take to notice the mouse. */
const WIGGLE_MS = 500;
/** Sites need a moment between a click and asking for a passkey. */
const PASSKEY_MS = 8_000;
/** Codes stay hidden for a while after they were used. Later, the number means nothing. */
const CODE_HIDDEN_MS = 5 * 60_000;
/** A code this close to its end could be too late when it arrives. */
const CODE_LEFT_MS = 3_000;
/** An address that sounds like a place to sign in. */
const SIGN_IN_PAGE = /log.?in|sign.?in|auth|session|account/i;

interface Options {
  /** What the agent calls this environment. */
  name: string;
  context: BrowserContext;
  secrets: () => Promise<Secret[]>;
  toHide: () => Promise<ToHide[]>;
  keep: (secret: Secret) => Promise<void>;
  sessionFile: string;
  allowPrivate: boolean;
  saveEveryMs: number;
}

interface Tab {
  page: Page;
  notices: string[];
  /** What the agent last saw, and which page that was. */
  seen?: { page: JSHandle; lines: string[] } | undefined;
  /** Hides random-looking text, because a new secret is on show. */
  private: boolean;
  status?: number | undefined;
  /** `from` is the page that made it. */
  requests: { id: string; from: string; request: Request; response?: Response }[];
  loading: Loading;
  device: Promise<PasskeyDevice>;
  /** The address we already said "you have a login for this" about. */
  hinted?: string | undefined;
}

/** Drives one Chromium. Wrap it in `sealed` before giving it to anyone. */
export class ChromiumRunner implements Runner {
  readonly gone: Promise<void>;
  readonly #options: Options;
  readonly #context: BrowserContext;
  readonly #tabs = new Map<string, Tab>();
  readonly #typed = new Set<string>();
  /** One-time codes that were filled in, and when to stop hiding them. */
  readonly #codes = new Map<string, number>();
  /** The last turn each login used a code for. Sites take a code only once. */
  readonly #turns = new Map<string, number>();
  #session: Session = newSession();
  readonly #timer: NodeJS.Timeout;
  #nextRequest = 1;
  #saving: Promise<void> = Promise.resolve();
  #stopping: Promise<void> | undefined;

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

  /**
   * The vault's secrets, and some it doesn't know: passwords someone typed, and login cookies.
   * HttpOnly is how a site says that not even its own pages may read a cookie.
   */
  async toHide(): Promise<ToHide[]> {
    const typed = [...this.#typed].map((value) => ({ name: 'typed password', value }));
    for (const [code, until] of this.#codes) if (until < Date.now()) this.#codes.delete(code);
    const codes = [...this.#codes.keys()].map((value) => ({ name: 'one-time code', value }));
    const cookies = (await this.#context.cookies().catch(() => []))
      .filter(({ httpOnly, value }) => httpOnly && value.length >= 16)
      .map(({ name, value }) => ({ name: `cookie ${name}`, value }));
    const secrets = await this.#options.toHide();
    return [...secrets, ...codes, ...cookies, ...typed];
  }

  async tabs(): Promise<TabInfo[]> {
    return Promise.all([...this.#tabs.keys()].map((id) => this.#info(id)));
  }

  async open(url: string): Promise<Look> {
    const address = checkAddress(finishAddress(url), this.#options.allowPrivate);
    const id = this.#adopt(await this.#context.newPage());
    try {
      await this.#visit(id, address);
    } catch (error) {
      // The agent never hears of this tab, so don't leave it behind.
      await this.#tabs.get(id)?.page.close();
      throw error;
    }
    return this.look(id);
  }

  async go(id: string, url: string): Promise<Look> {
    const address = finishAddress(url, this.#tab(id).page.url());
    await this.#visit(id, checkAddress(address, this.#options.allowPrivate));
    return this.look(id);
  }

  async back(id: string): Promise<Look> {
    const tab = this.#tab(id);
    tab.loading.forget();
    await tab.page.goBack({ waitUntil: 'domcontentloaded', timeout: LOAD_MS });
    await settle(tab);
    return this.look(id);
  }

  async close(id: string): Promise<void> {
    await this.#tab(id).page.close();
  }

  async look(id: string): Promise<Look> {
    const tab = this.#tab(id);
    await tab.page.waitForLoadState('domcontentloaded', { timeout: LOAD_MS }).catch(() => {});
    const lines = await this.#remember(tab);
    await this.#hint(id);
    return {
      ...(await this.#info(id)),
      lines: tab.private ? lines.map(hideRandom) : lines,
      hidden: [],
      notices: tab.notices.splice(0),
    };
  }

  async wait(id: string, text: string, ms: number): Promise<TabInfo & { found: boolean }> {
    const tab = this.#tab(id);
    const deadline = Date.now() + ms;
    const wanted = text.toLowerCase();
    for (;;) {
      // Hide first. Otherwise "found" would let someone guess a secret letter by letter.
      const { value } = hide(await this.#read(tab.page).catch(() => []), await this.toHide());
      const lines = tab.private ? value.map(hideRandom) : value;
      const found = lines.some((line) => line.toLowerCase().includes(wanted));
      if (found || Date.now() >= deadline) return { ...(await this.#info(id)), found };
      await sleep(Math.min(300, Math.max(0, deadline - Date.now())));
    }
  }

  async act(
    id: string,
    action: Action,
    more: { private?: boolean; passkey?: string | undefined } = {},
  ): Promise<Change> {
    const tab = this.#tab(id);
    if (more.private) tab.private = true;
    const { passkey } = more;
    const change = await this.#change(id, 'ref' in action ? action.ref : undefined, () =>
      passkey
        ? this.#withPasskey(tab, passkey, () => this.#do(tab.page, action))
        : this.#do(tab.page, action),
    );
    const isSame = !change.lines && change.added.length + change.gone.length === 0;
    if (action.do === 'click' && isSame && !tab.page.isClosed() && !(await hears(tab.page))) {
      const again = commandIn(this.#options.name, `go ${id} ${hideTokens(tab.page.url())}`);
      change.notices.push(
        `Clicks do not reach this page any more: Chromium has a box of its own open, like for paying. Open the page again: matcha ${again}`,
      );
    }
    return change;
  }

  /** The device answers for one login only, and only while this one thing is done. */
  async #withPasskey(tab: Tab, name: string, work: () => Promise<void>): Promise<void> {
    const login = (await this.#options.secrets()).find((item) => item.name === name);
    const address = tab.page.url();
    if (login) checkUse(login, [address]);
    if (login && login.kind !== 'login') {
      throw new MatchaError('BAD_INPUT', `${name} is a key for an API. Pick another name.`);
    }
    const touched = await (await tab.device).touch(login?.passkeys ?? [], async (answered) => {
      await work();
      await answered(PASSKEY_MS);
    });
    if (touched) await this.#keepPasskey(name, login, touched);
    tab.notices.push(
      !touched
        ? 'The page did not ask for a passkey.'
        : touched.made
          ? `Made a passkey and saved it in ${name}.`
          : `Used the passkey of ${name}.`,
    );
  }

  async #keepPasskey(name: string, login: Secret | undefined, touched: Touched): Promise<void> {
    const { passkey, username } = touched;
    await this.#options.keep({
      name,
      kind: 'login',
      sites: login?.sites ?? [passkey.site],
      ...(!login?.username && username && { username }),
      passkeys: [passkey],
    });
  }

  /** Does something, and says what it changed. A whole new page is shown as it is. */
  async #change(id: string, ref: string | undefined, work: () => Promise<void>): Promise<Change> {
    const tab = this.#tab(id);
    const { seen } = tab;
    const what = seen?.lines.find((line) => line.includes(`[${ref}]`));
    const done = { what: what?.trim().split(' [')[0], added: [], gone: [], hidden: [] };
    tab.loading.forget();
    await work();
    await settle(tab);
    if (tab.page.isClosed()) {
      const notices = [...tab.notices.splice(0), 'The page closed this tab.'];
      return { ...done, tab: id, url: '', title: '', notices };
    }
    if (!seen || !(await isStillOpen(tab.page, seen.page))) {
      return { ...done, ...(await this.look(id)) };
    }
    const { added, gone } = compare(seen.lines, await this.#remember(tab));
    return {
      ...done,
      ...(await this.#info(id)),
      added: tab.private ? added.map(hideRandom) : added,
      gone: tab.private ? gone.map(hideRandom) : gone,
      notices: tab.notices.splice(0),
    };
  }

  async #do(page: Page, action: Action): Promise<void> {
    switch (action.do) {
      case 'click':
        await use(action.ref, async () =>
          (await this.#find(page, action.ref)).click({ timeout: ACT_MS }),
        );
        break;
      case 'type':
        await use(action.ref, async () => {
          const field = await this.#find(page, action.ref);
          await field.fill(action.text, { timeout: ACT_MS });
          if (action.enter) await field.press('Enter', { timeout: ACT_MS });
        });
        break;
      case 'choose':
        await use(action.ref, async () =>
          (await this.#find(page, action.ref)).selectOption(
            { label: action.option },
            { timeout: ACT_MS },
          ),
        );
        break;
      case 'press':
        await page.keyboard.press(action.key);
        break;
      case 'scroll':
        await page.keyboard.press(action.to === 'down' ? 'PageDown' : 'PageUp');
        break;
    }
  }

  async fill(
    id: string,
    ref: string,
    name: string,
    more: { user?: string | undefined; enter?: boolean; code?: boolean } = {},
  ): Promise<Change> {
    const { page } = this.#tab(id);
    const secret = await this.#secret(name);
    const field = await (await this.#find(page, ref)).elementHandle({ timeout: ACT_MS });
    if (!field) throw stale(ref);
    const put = await this.#preparePut(field, secret, more.code ? 'code' : 'value');
    const { user, enter } = more;
    const { username: text } = secret;
    if (user && !text) {
      throw new MatchaError('BAD_INPUT', `${name} has no user name saved. Type it yourself.`, {
        next: `type ${id} ${user} <user name>`,
      });
    }
    return this.#change(id, ref, async () => {
      if (user && text) await this.#do(page, { do: 'type', ref: user, text, enter: false });
      await put();
      if (enter) await field.press('Enter', { timeout: ACT_MS }).catch(() => {});
    });
  }

  async #secret(name: string): Promise<Secret> {
    const secret = (await this.#options.secrets()).find((item) => item.name === name);
    if (secret) return secret;
    throw new MatchaError('NOT_FOUND', `There is no secret called ${name} here.`, {
      next: 'secrets',
    });
  }

  /**
   * Every value a page gets goes through here. Checks first, against the exact element that is
   * then filled. If the page changes in between, filling fails instead of landing somewhere
   * we did not check.
   */
  async #preparePut(
    field: ElementHandle,
    secret: Secret,
    what: 'value' | 'code',
  ): Promise<() => Promise<void>> {
    const { name, kind, value, code } = secret;
    checkUse(secret, await addressesOf(field));
    const type = (await field.getAttribute('type'))?.toLowerCase();
    if (what === 'code') {
      if (!code) {
        throw new MatchaError(
          'BAD_INPUT',
          `${name} has no one-time codes. A person may have them.`,
          {
            next: `ask secret "The setup key for the codes of ${name}" --name ${name} --site ${secret.sites[0]}`,
          },
        );
      }
      return async () => putCode(field, await this.#freshCode(name, code));
    }
    if (!value) {
      const { has } = secretInfo(secret);
      const other = has.includes('passkey') ? '--passkey' : '--code';
      throw new MatchaError('BAD_INPUT', `${name} has no password, only a ${has}. See ${other}.`);
    }
    // Otherwise a page could talk the agent into posting a password as a comment.
    if (kind === 'login' && type !== 'password') {
      throw new MatchaError('NOT_ALLOWED', `${name} is a login. It only goes in password fields.`);
    }
    return async () => {
      try {
        await field.fill(value, { timeout: ACT_MS });
      } catch {
        throw new MatchaError('BAD_INPUT', 'That is not a field that can be filled.');
      }
      if ((await field.inputValue()) !== value) {
        throw new MatchaError('SITE_CHANGED', 'The field did not keep the full value.');
      }
    };
  }

  /** A code that was not used yet and will not run out on the way. May wait for the next one. */
  async #freshCode(name: string, seed: CodeSeed): Promise<string> {
    const now = Date.now();
    const next = (turnAt(seed, now) + 1) * seed.period * 1000;
    const isUsed = this.#turns.get(name) === turnAt(seed, now);
    if (isUsed || next - now < CODE_LEFT_MS) await sleep(next - now + 100);
    const at = Date.now();
    this.#turns.set(name, turnAt(seed, at));
    const code = await codeAt(seed, at);
    this.#codes.set(code, at + CODE_HIDDEN_MS);
    return code;
  }

  async signIn(name: string, given?: string): Promise<SignedIn> {
    const login = await this.#secret(name);
    if (login.kind !== 'login') {
      throw new MatchaError('BAD_INPUT', `${name} is a key for an API, not a login.`, {
        next: 'help request',
      });
    }
    if (!given && !login.page) {
      throw new MatchaError(
        'NOT_FOUND',
        `Nobody has signed in with ${name} yet, so its sign-in page is not known. Open that page, then: matcha ${commandIn(this.#options.name, `sign-in ${name} <tab>`)}`,
        { next: `open ${login.sites[0]}` },
      );
    }
    const id = given ?? (await this.open(login.page ?? '')).tab;
    const tab = this.#tab(id);
    const { page, loading } = tab;
    const start = page.url();
    checkUse(login, [start]);

    const put = async (field: AskedField['field'], what: 'password' | 'code') =>
      (await this.#preparePut(field, login, what === 'code' ? 'code' : 'value'))();
    const requests = () => tab.requests.at(-1)?.id;
    const parts = { page, loading, login, put, requests };
    let progress: Progress | undefined;
    if (login.passkeys?.length) {
      const touched = await (await tab.device).touch(login.passkeys, async (answered) => {
        // Making a passkey is not signing in.
        const used = async (ms: number) => (await answered(ms)) === 'used';
        progress = await signIn({ ...parts, answered: used });
      });
      if (touched) await this.#keepPasskey(name, login, touched);
    } else {
      progress = await signIn(parts);
    }
    const { signed_in = false, did = [], stopped } = progress ?? {};
    if (signed_in) {
      const { origin, pathname } = new URL(start);
      this.#session.logins[siteOf(new URL(start).host)] = {
        secret: name,
        at: new Date().toISOString(),
      };
      await this.#options.keep({
        ...{ name, kind: 'login', sites: login.sites },
        page: origin + pathname,
      });
    }
    // The hint would only repeat what was just done.
    tab.hinted = page.url();
    return { ...(await this.look(id)), signed_in, did, ...explain(login, id, did, stopped) };
  }

  async save(
    id: string,
    ref: string,
    { name, as, username }: { name: string; as: 'key' | 'password' | 'code'; username?: string },
  ): Promise<SecretInfo & { letters: number }> {
    const tab = this.#tab(id);
    const field = await (await this.#find(tab.page, ref)).elementHandle({ timeout: ACT_MS });
    if (!field) throw stale(ref);
    const addresses = await addressesOf(field);
    const { host } = new URL(addresses[0] ?? '');
    if (!addresses.every((address) => siteCovers(host, address))) {
      throw new MatchaError('NOT_ALLOWED', 'A secret can only be saved from a secure page.');
    }
    const link = await field.getAttribute('href');
    const shown = await field.inputValue().catch(() => field.textContent());
    const value = (link?.startsWith('otpauth:') ? link : shown)?.trim() ?? '';
    if (as !== 'code' && (value.length < SHORTEST_SECRET || /\s/.test(value))) {
      throw new MatchaError(
        'BAD_INPUT',
        `${ref} does not hold just a secret: ${value.length} letters${/\s/.test(value) ? ', with spaces' : ''}. Pick the ref of the value itself.`,
      );
    }
    const secret: Secret = {
      name,
      kind: as === 'key' ? 'api_key' : 'login',
      // Keys are shown on one part of a site and used on another, like api.example.com.
      sites: [as === 'key' ? siteOf(host) : host],
      ...(username && { username }),
      ...(as === 'code' ? { code: readSeed(value) } : { value }),
    };
    await this.#options.keep(secret);
    // From now on the vault knows it, so it is hidden by name.
    tab.private = false;
    const saved = await this.#secret(name);
    return { ...secretInfo(saved), letters: value.length };
  }

  async request(wanted: WebRequest): Promise<WebAnswer> {
    const url = finishAddress(wanted.url);
    const secrets = await this.#options.secrets();
    return askApi({ ...wanted, url }, secrets, this.#options.allowPrivate);
  }

  async sites(): Promise<EnvInfo['sites']> {
    return countState(this.#context, this.#session);
  }

  /** Writes what another environment needs to start with the same logins. */
  async copyTo(sessionFile: string, sites?: string[]): Promise<{ notices: string[] }> {
    const { origins, logins } = this.#session;
    const { state, notices } = await takeState(this.#context, origins, sites);
    await writeSession(sessionFile, {
      ...newSession(),
      origins: origins.filter((origin) => isPartOf(new URL(origin).host, sites)),
      logins: Object.fromEntries(Object.entries(logins).filter(([site]) => isPartOf(site, sites))),
      arrived: state,
    });
    return { notices };
  }

  async html(id: string, ref: string): Promise<{ inside: string[]; html: string }> {
    const tab = this.#tab(id);
    await this.#rememberPasswords(tab.page);
    const found = await (await this.#find(tab.page, ref)).evaluate((element) => {
      const inside: string[] = [];
      for (let at = element.parentElement; at; at = at.parentElement) {
        const names = [at.id && `#${at.id}`, ...[...at.classList].map((name) => `.${name}`)];
        inside.unshift(at.localName + names.join(''));
      }
      return { inside, html: element.outerHTML };
    });
    return tab.private ? { ...found, html: hideRandom(found.html) } : found;
  }

  async requests(id: string): Promise<RequestInfo[]> {
    return this.#tab(id).requests.map(({ id: request, request: made, response }) => ({
      request,
      method: made.method(),
      url: hideTokens(made.url()),
      type: made.resourceType(),
      status: response?.status() ?? 0,
    }));
  }

  async body(id: string, request: string): Promise<string> {
    const tab = this.#tab(id);
    const found = tab.requests.find((item) => item.id === request);
    if (!found) {
      throw new MatchaError('NOT_FOUND', `There is no request ${request}.`, {
        next: `network ${id}`,
      });
    }
    const type = found.response?.headers()['content-type'] ?? '';
    if (found.response && !/json|text|javascript|xml/.test(type)) {
      throw new MatchaError('NOT_SUPPORTED', `${request} is not text. It is ${type || 'unnamed'}.`);
    }
    const body = await found.response?.text().catch(() => undefined);
    if (body === undefined) {
      throw new MatchaError(
        'NOT_FOUND',
        `The answer to ${request} is gone, because its page is closed. Go there again, then use the newest request.`,
        { next: `go ${id} ${hideTokens(found.from)}` },
      );
    }
    await this.#rememberPasswords(tab.page);
    return tab.private ? hideRandom(hideTokens(body)) : hideTokens(body);
  }

  async picture(id: string): Promise<Picture> {
    const { page } = this.#tab(id);
    const image = await page.screenshot({
      type: 'jpeg',
      quality: 65,
      scale: 'css',
      caret: 'initial',
      timeout: ACT_MS,
    });
    const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
    return { data: image.toString('base64'), width, height };
  }

  async hand(id: string, input: Hand): Promise<void> {
    const { page } = this.#tab(id);
    switch (input.do) {
      case 'click':
        await page.mouse.click(input.x, input.y);
        break;
      case 'scroll':
        await page.mouse.move(input.x, input.y);
        await page.mouse.wheel(0, input.by);
        break;
      case 'text':
        await page.keyboard.type(input.text);
        break;
      case 'key':
        await page.keyboard.press(input.key);
        break;
    }
    await this.#rememberPasswords(page);
  }

  async tryWay(
    sheet: Sheet,
    shortcut: string,
    index: number,
    inputs: Record<string, string>,
    limit: number,
  ): Promise<PagesResult> {
    const way = sheet.shortcuts[shortcut]?.ways[index];
    if (!way) throw new MatchaError('NOT_FOUND', `${shortcut} has no way number ${index + 1}.`);
    const start = checkAddress(addressFor(sheet, way, inputs), this.#options.allowPrivate);
    const page = await this.#context.newPage();
    const loading = new Loading(page);
    const getPage = async (next?: string) => {
      const address = next ? checkAddress(next, this.#options.allowPrivate) : start;
      const fetched =
        way.via === 'request'
          ? await requestFrom(page, address, way.headers)
          : await openAndRead(page, address, way.read, async () => {
              await loading.settle(SHORTCUT_SETTLE_MS);
              for (const step of next ? [] : way.steps) {
                await take(page, step, inputs);
                await loading.settle(SHORTCUT_SETTLE_MS);
              }
            });
      // Hide first here too: which rows match must not give a secret away.
      return hide(fetched, await this.toHide()).value;
    };
    try {
      return await readPages(sheet, way.read, limit, getPage);
    } catch (error) {
      const missing = error instanceof MatchaError && error.code === 'NOT_FOUND';
      return { ok: false, reason: missing ? 'not_found' : 'broken', problem: firstLine(error) };
    } finally {
      await page.close().catch(() => {});
    }
  }

  /** Brings back what Chromium forgets: cookies without an end date, and open tabs. */
  async restore(): Promise<void> {
    const { arrived, ...session } = await readSession(this.#options.sessionFile);
    this.#session = session;
    if (arrived) {
      await this.#context.setStorageState(arrived);
      await this.#save();
    }
    await this.#context.addCookies(session.cookies);
    // Tabs keep their names, or an agent could come back and act on the wrong one.
    await Promise.all(
      session.tabs.map(async ({ id, url, storage }) => {
        const page = await this.#context.newPage();
        if (storage) await putStorage(page, url, storage).catch(() => {});
        this.#adopt(page, id);
        await this.#visit(id, url).catch(() => {
          this.#tabs.get(id)?.notices.push(`Could not reopen ${url}`);
        });
      }),
    );
  }

  stop(): Promise<void> {
    this.#stopping ??= (async () => {
      try {
        await this.#save();
      } finally {
        await this.#context.close();
      }
    })();
    return this.#stopping;
  }

  /** One save at a time. */
  #save(): Promise<void> {
    const save = async () => {
      const all = (await this.#context.cookies()) as Session['cookies'];
      const cookies = all.filter((cookie) => cookie.expires === -1);
      const open = [...this.#tabs].filter(([, { page }]) => /^https?:/.test(page.url()));
      const tabs = await Promise.all(
        open.map(async ([id, { page }]) => {
          const storage = await readStorage(page);
          return { id, url: page.url(), ...(storage && { storage }) };
        }),
      );
      await writeSession(this.#options.sessionFile, { ...this.#session, cookies, tabs });
    };
    this.#saving = this.#saving.catch(() => {}).then(save);
    return this.#saving;
  }

  #adopt(page: Page, id = `t${this.#session.nextTab++}`): string {
    const notices: string[] = [];
    const loading = new Loading(page);
    const device = PasskeyDevice.plugIn(this.#context, page);
    // It is only missed when a passkey is needed, and then the error comes up again.
    device.catch(() => {});
    const tab: Tab = { page, notices, private: false, requests: [], loading, device };
    this.#tabs.set(id, tab);
    page.on('close', () => this.#tabs.delete(id));
    page.on('framenavigated', (frame) => {
      const { origin } = new URL(frame.url());
      if (frame !== page.mainFrame() || !origin.startsWith('http')) return;
      if (!this.#session.origins.includes(origin)) this.#session.origins.push(origin);
    });
    page.on('crash', () => notices.push('The page crashed. Go to an address to start again.'));
    page.on('popup', (popup) => notices.push(`A new tab opened: ${this.#adopt(popup)}`));
    page.on('download', () => notices.push('The page offered a download. Downloads are off.'));
    page.on('dialog', async (dialog) => {
      notices.push(`The page showed a ${dialog.type()} and it was dismissed: ${dialog.message()}`);
      await dialog.dismiss().catch(() => {});
    });

    page.on('request', (request) => {
      const from = request.isNavigationRequest() ? request.url() : page.url();
      tab.requests.push({ id: `r${this.#nextRequest++}`, from, request });
      if (tab.requests.length > MOST_REQUESTS) tab.requests.shift();
    });
    page.on('response', (response) => {
      const request = response.request();
      const made = tab.requests.find((item) => item.request === request);
      if (made) made.response = response;
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
        tab.status = response.status();
      }
    });
    return id;
  }

  #tab(id: string): Tab {
    const tab = this.#tabs.get(id);
    if (!tab) throw new MatchaError('NOT_FOUND', `There is no tab ${id}.`, { next: 'status' });
    return tab;
  }

  async #info(id: string): Promise<TabInfo> {
    const { page, status } = this.#tab(id);
    const title = await page.title().catch(() => '');
    return { tab: id, url: page.url(), title, ...(status !== undefined && { status }) };
  }

  /** An agent that sees a sign-in page should not have to remember what is in the vault. */
  async #hint(id: string): Promise<void> {
    const tab = this.#tab(id);
    const address = tab.page.url();
    if (tab.hinted === address) return;
    tab.hinted = address;
    const login = (await this.#options.secrets()).find(
      ({ kind, sites }) => kind === 'login' && sites.some((site) => siteCovers(site, address)),
    );
    const asked = login && (await findAsked(tab.page, login.sites).catch(() => undefined));
    const isSignIn = asked?.asks === 'password' || SIGN_IN_PAGE.test(new URL(address).pathname);
    if (login && asked && asked.asks !== 'new password' && isSignIn) {
      const command = commandIn(this.#options.name, `sign-in ${login.name} ${id}`);
      tab.notices.push(`You have a login for this page: matcha ${command}`);
    }
  }

  /** Reads the page, and keeps it to compare with later. */
  async #remember(tab: Tab): Promise<string[]> {
    const page = await tab.page.evaluateHandle(() => globalThis);
    await this.#rememberPasswords(tab.page);
    const lines = await this.#read(tab.page);
    // Again: a password may have been filled in while we were reading.
    await this.#rememberPasswords(tab.page);
    await tab.seen?.page.dispose().catch(() => {});
    tab.seen = { page, lines };
    return lines;
  }

  async #read(page: Page): Promise<string[]> {
    return tidy(await page.ariaSnapshot({ mode: 'ai', timeout: LOAD_MS }), page.url());
  }

  async #visit(id: string, address: string): Promise<void> {
    const tab = this.#tab(id);
    const { page } = tab;
    tab.loading.forget();
    // Sent back to the same sign-in page? Then the hint is news again.
    tab.hinted = undefined;
    await tab.device.catch(() => {});
    try {
      await page.goto(address, { waitUntil: 'domcontentloaded', timeout: LOAD_MS });
    } catch (error) {
      throw new MatchaError('SITE_CHANGED', `The page did not load. ${firstLine(error)}`);
    }
    await settle(tab);
    if (placeOf(address) !== placeOf(page.url())) {
      tab.notices.push(`You asked for ${address}, but the site sent you here.`);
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
  await openBlank(page, address, LOAD_MS);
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

/** Opens an address, does what is needed there, and reads the page once the browser has built it. */
async function openAndRead(
  page: Page,
  address: string,
  { rows, empty }: Extract<Way, { via: 'page' }>['read'],
  steps: () => Promise<void>,
): Promise<Fetched> {
  const response = await page.goto(address, { waitUntil: 'domcontentloaded', timeout: LOAD_MS });
  await steps();
  const ready = page.locator(empty ? `${rows}, ${empty}` : rows).first();
  // Not showing up is fine here. The reader decides what it means.
  await ready.waitFor({ state: 'attached', timeout: ACT_MS }).catch(() => {});
  return { status: response?.status() ?? 200, url: page.url(), body: await page.content() };
}

async function take(page: Page, step: Step, inputs: Record<string, string>): Promise<void> {
  if ('click' in step) await page.locator(step.click).first().click({ timeout: ACT_MS });
  else if ('click_text' in step) await clickText(page, fillText(step.click_text, inputs).trim());
  else if ('press' in step) await page.keyboard.press(step.press);
  else await page.locator(step.into).first().fill(fillText(step.type, inputs), { timeout: ACT_MS });
}

/** People type "mystery" for "Mystery", so capitals only matter when both are there. */
async function clickText(page: Page, text: string): Promise<void> {
  if (!text) return; // An optional input that was left out.
  const pattern = text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll(/\s+/g, '\\s+');
  const any = page.getByText(new RegExp(`^\\s*${pattern}\\s*$`, 'i')).filter({ visible: true });
  const exact = page.getByText(text, { exact: true }).filter({ visible: true });
  await any
    .first()
    .waitFor({ timeout: ACT_MS })
    .catch(() => {
      throw new MatchaError('NOT_FOUND', `Nothing on the page says "${text}".`);
    });
  const found = (await exact.count()) > 0 ? exact : any;
  await found.first().click({ timeout: ACT_MS });
}

/** Where an element lives: its own frame first, then every frame around it. */
async function addressesOf(field: ElementHandle): Promise<string[]> {
  const addresses: string[] = [];
  for (let at = await field.ownerFrame(); at; at = at.parentFrame()) addresses.push(at.url());
  return addresses.length > 0 ? addresses : ['about:blank'];
}

/** The one rule for every secret: it only goes to its own sites. */
function checkUse({ name, sites }: Secret, addresses: string[]): void {
  for (const address of addresses) {
    if (sites.some((site) => siteCovers(site, address))) continue;
    const host = URL.parse(address)?.hostname || '<host>';
    throw new MatchaError(
      'NOT_ALLOWED',
      `${name} may only be used on ${sites.join(', ')}, over https.`,
      { next: `ask yes "why ${host} needs ${name}" --name ${name} --site ${host}` },
    );
  }
}

/** Some sites have one small box for each digit, and move on by themselves. */
async function putCode(field: ElementHandle, code: string): Promise<void> {
  if ((await field.getAttribute('maxlength')) === '1') {
    await field.focus();
    await field.type(code, { delay: 20 });
    return;
  }
  await field.fill(code, { timeout: ACT_MS }).catch(() => {
    throw new MatchaError('BAD_INPUT', 'That is not a field that can be filled.');
  });
}

/** What happened when signing in did not work out, and the best thing to do about it. */
function explain(
  { name, sites }: Secret,
  tab: string,
  did: string[],
  stopped: Progress['stopped'],
): Pick<SignedIn, 'problem' | 'next'> {
  if (!stopped && did.length === 0) {
    return { problem: 'Nothing here asks for a login. Maybe you are signed in already.' };
  }
  if (!stopped) {
    if (did.some((step) => step !== 'user name')) return {};
    return { problem: `The page took the user name of ${name}, but then asked for nothing.` };
  }
  if (stopped.why === 'new password') {
    return { problem: 'This page is for making an account or a new password, not for signing in.' };
  }
  if (stopped.why !== 'missing') {
    const what =
      stopped.why === 'says no'
        ? 'The page seems to say that it did not work. Read it first.'
        : `The page asks for the ${stopped.asks} again, so it was not accepted.`;
    return {
      problem: `${what} Do not keep trying: sites lock accounts for that.`,
      next: `ask help "Sign in to ${name}" --tab ${tab}`,
    };
  }
  const { asks } = stopped;
  const next: Record<string, string> = {
    code: `ask help "Type the code for ${name}" --tab ${tab}`,
    password: `ask secret "The password for ${name}" --name ${name} --site ${sites[0]}`,
    'user name': `look ${tab} --actions`,
  };
  return { problem: `The page asks for a ${asks}, and ${name} has none.`, next: next[asks] };
}

/** Some sites keep your login in the tab itself, and Chromium forgets that on restart. */
const readStorage = (page: Page) =>
  page
    .evaluate(() => (sessionStorage.length > 0 ? { ...sessionStorage } : undefined))
    .catch(() => undefined) as Promise<Record<string, string> | undefined>;

async function putStorage(page: Page, url: string, storage: Record<string, string>) {
  await openBlank(page, url, LOAD_MS);
  await page.evaluate((all) => Object.assign(sessionStorage, all), storage);
}

const stale = (ref: string) =>
  new MatchaError('REF_STALE', `${ref} is not on the page any more. Look at the tab again.`);

/** Gives a page time to finish. When that is not enough, the agent hears it. */
async function settle({ loading, notices }: Tab): Promise<void> {
  const still = 'The page was still loading, so there may be more. Look again in a moment.';
  if (!(await loading.settle(SETTLE_MS)) && !notices.includes(still)) notices.push(still);
}

/** An address without what sites like to add or drop. */
function placeOf(address: string): string {
  const { host, pathname } = new URL(address);
  return host.replace(/^www\./, '') + pathname.replace(/\/$/, '');
}

/** Explains why an action could not happen, without Playwright's long logs. */
/** Some of Chromium's own boxes take every click, and are not in the page. So wiggle the mouse. */
async function hears(page: Page): Promise<boolean> {
  const heard = page.frames().map((frame) =>
    frame
      .evaluate(
        (ms) =>
          new Promise<boolean>((resolve) => {
            addEventListener('mousemove', () => resolve(true), { capture: true, once: true });
            setTimeout(resolve, ms, false);
          }),
        WIGGLE_MS,
      )
      // It is moving to another page, so it did hear us.
      .catch(() => true),
  );
  for (const at of [3, 4, 5, 6]) {
    await page.mouse.move(at, at);
    await sleep(WIGGLE_MS / 5);
  }
  return (await Promise.all(heard)).includes(true);
}

async function use(ref: string, work: () => Promise<unknown>): Promise<void> {
  try {
    await work();
  } catch (error) {
    if (error instanceof MatchaError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    const covered = /<([^>]{1,80})>.* intercepts pointer events/.exec(message)?.[1];
    if (covered) throw new MatchaError('BAD_INPUT', `${ref} is covered by something: <${covered}>`);
    const why = /did not find some options/.test(message)
      ? 'That option is not in the list.'
      : /not an? <(input|select)>|not a <select>|Element is not an/.test(message)
        ? 'It is the wrong kind of thing for that.'
        : /not enabled/.test(message)
          ? 'It is switched off.'
          : /not visible|outside of the viewport/.test(message)
            ? 'It can not be seen.'
            : firstLine(error);
    throw new MatchaError('BAD_INPUT', `Could not use ${ref}. ${why}`);
  }
}

/** True while the page we looked at has not been replaced by another. */
const isStillOpen = (page: Page, seen: JSHandle) =>
  page.evaluate((window) => window === globalThis, seen).catch(() => false);

/** Playwright's errors carry long logs with page content. The first line is enough. */
const firstLine = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? '';
