/// <reference lib="dom" />
// Some functions in this file run inside the page.
import { setTimeout as sleep } from 'node:timers/promises';
import {
  type Censor,
  type CodeSeed,
  codeAt,
  type Found,
  heldBy,
  hide,
  hideRandom,
  hideTokens,
  isHidden,
  type KeyOnPage,
  keysOn,
  lettersIn,
  mayHold,
  type NewKey,
  NO_PASSKEY,
  newKeysIn,
  newKeysInData,
  newKeysInPage,
  randomIn,
  readSeed,
  type Secret,
  SHORTEST_SECRET,
  saysSo,
  secretInfo,
  shapes,
  type ToHide,
  turnAt,
  type Unhidden,
  withShapeIn,
} from '@matcha/core';
import { isPage } from '@matcha/manifest';
import {
  commandIn,
  MatchaError,
  type SecretInfo,
  siteCovers,
  siteOf,
  type TabInfo,
} from '@matcha/protocol';
import type { BrowserContext, ElementHandle, Frame, JSHandle, Page } from 'playwright-core';
import { findAsked } from './fields.ts';
import { ACT_MS } from './hands.ts';
import { FRAME_MS, framesOf, soon } from './loading.ts';
import type { Touched } from './passkeys.ts';
import type { Tab } from './tab.ts';
import { type Shown, Unnamed } from './unnamed.ts';

/** Sites need a moment between a click and asking for a passkey. */
const PASSKEY_MS = 8_000;
/** Codes stay hidden for a while after they were used. Later, the number means nothing. */
const CODE_HIDDEN_MS = 5 * 60_000;
/** A code this close to its end could be too late when it arrives. */
const CODE_LEFT_MS = 3_000;
/** An address that sounds like a place to sign in. */
const SIGN_IN_PAGE = /log.?in|sign.?in|auth|session|account/i;

/** Who gave it a name like this knows that it is no secret. */
const IS_ID = /(?:^|_)(?:id|ids|uuid|sha\d*|commit|hash|checksum|digest|version|number|url|link)$/;
/** One page can be full of checksums. */
const MOST_AT_ONCE = 500;
/** Data can have thousands of ids. The oldest go first. */
const MOST_KNOWN = 50_000;
/** Letters. New keys come in files that hold little else. */
const SMALL_FILE = 20_000;

/** The keys that change what is in a field. All others only move around, or send it. */
const WRITES = /^(?:.|Space|Backspace|Delete)$/;
/** These only do that in some fields. */
const SOMETIMES = /^(?:Enter|ArrowUp|ArrowDown)$/;

interface Written {
  text: string;
  /** Other keys that change it. */
  also: string[];
}
const NOTHING: Written = { text: '', also: [] };

const lettersOf = (text: string) => text.replaceAll(/[^A-Za-z\d]+/g, '').toLowerCase();

interface Numbered {
  /** Like h1. */
  number: string;
  isNew: boolean;
  isSure: boolean;
}

interface Options {
  /** What the agent calls this environment. */
  name: string;
  context: BrowserContext;
  /** The secrets this environment may use. */
  secrets: () => Promise<Secret[]>;
  /** All that the vault wants hidden. */
  toHide: () => Promise<ToHide[]>;
  keep: (secret: Secret) => Promise<void>;
  censor: Censor;
  /** A number for a secret without a name, like h1. */
  nextHidden: () => string;
}

interface As {
  name: string;
  as: 'key' | 'password' | 'code';
  username?: string | undefined;
  tags?: string[] | undefined;
}

/** Everything that touches a secret's value: what may never show, and where each one may go. */
export class Secrets {
  readonly unnamed: Unnamed;
  readonly #options: Options;
  /** What looks like a secret, but the agent has it already, or it turned out to be only an id. */
  readonly #known = new Set<string>();
  /** What the vault has. It shows with its name, and not only as something hidden. */
  #kept = new Set<string>();
  /** The same, however a page draws them. */
  #keptLetters = new Set<string>();
  /** The same, to hide them. */
  #keptOnes: ToHide[] = [];
  readonly #typed = new Set<string>();
  /** What was in a field to type a password in. It never becomes a key. */
  readonly #passwords = new Set<string>();
  /** Keys and secrets go in one after the other, so that no key lands in what was just filled in. */
  readonly #putting = new WeakMap<Page, Promise<unknown>>();
  /** One-time codes that were filled in, and when to stop hiding them. */
  readonly #codes = new Map<string, number>();
  /** The last turn each login used a code for. Sites take a code only once. */
  readonly #turns = new Map<string, number>();

  constructor(options: Options) {
    this.#options = options;
    this.unnamed = new Unnamed(options.nextHidden);
  }

  /**
   * The vault's secrets, and some it doesn't know: new ones that a site showed, passwords someone
   * typed, and login cookies. HttpOnly is how a site says that not even its own pages may read a cookie.
   */
  async toHide(): Promise<ToHide[]> {
    const cookies = await this.#cookies();
    const secrets = await this.#keptNow();
    const [codes, typed] = this.#filled();
    return [...secrets, ...codes, ...this.unnamed.toHide(), ...cookies, ...typed];
  }

  async #cookies(): Promise<ToHide[]> {
    return (await this.#options.context.cookies().catch(() => []))
      .filter(({ httpOnly, value }) => httpOnly && value.length >= 16)
      .map(({ name, value }) => ({ name: `cookie ${name}`, value }));
  }

  /** One-time codes that were filled in, and passwords that someone typed. */
  #filled(): [codes: ToHide[], typed: ToHide[]] {
    for (const [code, until] of this.#codes) if (until < Date.now()) this.#codes.delete(code);
    return [
      [...this.#codes.keys()].map((value) => ({ name: 'one-time code', value })),
      [...this.#typed].map((value) => ({ name: 'typed password', value })),
    ];
  }

  async #keptNow(): Promise<ToHide[]> {
    const secrets = await this.#options.toHide();
    this.#keptOnes = secrets;
    this.#kept = new Set(secrets.map(({ value }) => value));
    this.#keptLetters = new Set([...this.#kept].map(lettersOf));
    return secrets;
  }

  /**
   * Gives each of these a number, so that it can be saved without anyone seeing it. Not the ones that
   * the vault has: those have a name already, and come without a number.
   */
  async number(all: Shown[]): Promise<Numbered[]> {
    const wanted = all.filter(({ value }) => !this.#known.has(value));
    if (wanted.length === 0) return [];
    await this.#keptNow();
    // With more than fit, those that are sure to be one matter most.
    const found = wanted
      .filter(({ value }) => !this.#keptLetters.has(lettersOf(value)))
      .sort((a, b) => Number(b.isSure) - Number(a.isSure));
    this.unnamed.addMore(found.slice(MOST_AT_ONCE));
    return found
      .slice(0, MOST_AT_ONCE)
      .map((shown) => ({ ...this.unnamed.add(shown), isSure: shown.isSure }));
  }

  /** The same for a whole page. `from` finds out where each one is. */
  async numberOn(
    outline: string,
    from: (keys: KeyOnPage[]) => Promise<Shown[]>,
  ): Promise<Numbered[]> {
    await this.#keptNow();
    const { keys, ids } = keysOn(outline, this.#named());
    this.#know(ids);
    return this.number(await from(keys.filter(({ value }) => !this.#known.has(value))));
  }

  /** What people see can be in capitals, and then it is still the same one. */
  async numberInSight(text: string, from: string[]): Promise<Numbered[]> {
    const hidden = this.unnamed.toHide().map(({ value }) => value);
    const had = new Set([...hidden, ...this.#known].map(lettersOf));
    const keys = await this.newIn([text]);
    const others = keys.filter(({ value }) => !had.has(lettersOf(value)));
    return this.number(others.map((key) => ({ ...key, from })));
  }

  /** What looks like a secret in these texts, and has no name yet. */
  async newIn(texts: string[]): Promise<NewKey[]> {
    await this.#keptNow();
    const known = mayHold(texts.join('\n'), this.#named());
    return texts.flatMap((text) => newKeysIn(text, '', known));
  }

  /**
   * What is hidden by its name. Not a new key in a password field that nobody can type in: that gets a
   * number, so that it can be saved.
   */
  #named(): ToHide[] {
    const [codes, typed] = this.#filled();
    const isKey = (value: string) =>
      this.unnamed.has(value) || newKeysIn(value).some((key) => key.value === value);
    const passwords = [...this.#passwords].map((value) => ({ name: 'typed password', value }));
    return [
      ...[...this.#keptOnes, ...codes, ...passwords],
      ...typed.filter(({ value }) => !isKey(value)),
    ];
  }

  /** An agent that wrote something, or that goes to its address, has it already. */
  knows(text: string): void {
    this.#know(randomIn(text));
  }

  #know(keys: string[]): void {
    for (const key of keys) {
      const hasShape = shapes.some(([, pattern]) => key.search(pattern) >= 0);
      if (!hasShape && !this.unnamed.has(key) && !this.#kept.has(key)) this.#known.add(key);
    }
    for (const oldest of this.#known) {
      if (this.#known.size <= MOST_KNOWN) break;
      this.#known.delete(oldest);
    }
  }

  /**
   * Hides what has a name or a number, and then everything else that looks like a secret. Not in
   * addresses.
   */
  readonly quiet = <T>(data: T): T =>
    hide(data, [...this.#named(), ...this.unnamed.toHide()], (text) =>
      hideRandom(text, (value) => {
        if (this.#known.has(value) || this.#kept.has(value)) return value;
        // Nobody can tell any more where it was, but the agent can still ask to see it.
        if (this.unnamed.size < MOST_AT_ONCE) {
          const isSure = saysSo(text);
          this.unnamed.add({ value, what: lettersIn(value), isSure, from: [] });
        }
        return this.unnamed.say(value);
      }),
    ).value;

  /** Hides what the manifests want hidden, in what came from these addresses. */
  async censored<T>(data: T, from: string[]): Promise<T> {
    const veil = this.#options.censor.at(from);
    if (veil.rules.length === 0) return data;
    // Of a secret with an email address in it, nothing may be left over. So secrets go first.
    return veil.hide(hide(data, await this.toHide()).value).value;
  }

  quietAddress = (url: string) =>
    hideTokens(hide(url, [...this.#named(), ...this.unnamed.toHide()]).value);

  /** What a list of tabs says of one. */
  async about({ url, title, ...rest }: TabInfo): Promise<TabInfo> {
    await this.#keptNow();
    const seen = { url: this.quietAddress(url), title: hideTokens(this.quiet(title)) };
    const safe = await this.censored(seen, [url]).catch(() => ({
      // Nobody can read its manifest, and the list should still tell that it is there.
      ...{ url: URL.parse(url)?.origin ?? '', title: '' },
    }));
    return { ...rest, ...safe };
  }

  /** Hides the secrets in what a site answered. `from` is like in `Shown`. */
  async hideIn(data: string, from: string[]): Promise<string> {
    await this.numberIn(data, from);
    const safe = hide(data, await this.toHide()).value;
    const more = (value: string) => (this.unnamed.isMore(value) ? this.say(value) : value);
    return hideTokens(hideRandom(safe, more), this.say);
  }

  /**
   * Only remembers them. In a page it takes all of the words around one to know it, and not just a part of it. When
   * only `some` of it is shown, those in there are enough: a thousand pages would push out the ones that an agent saw.
   */
  async numberIn(data: string, from: string[], some?: unknown): Promise<void> {
    const { keys, passwords } = await this.#newOn(data);
    const shown = some === undefined ? undefined : JSON.stringify(some);
    const isIn = (value: string) => shown?.includes(JSON.stringify(value).slice(1, -1)) ?? true;
    for (const one of passwords) if (isIn(one)) this.#typed.add(one);
    await this.number(keys.filter(({ value }) => isIn(value)).map((key) => ({ ...key, from })));
  }

  async #newOn(data: string): Promise<{ keys: NewKey[]; passwords: string[] }> {
    await this.#keptNow();
    const known = [...this.#named(), ...(await this.#cookies())];
    const { keys, passwords } = isPage(data)
      ? newKeysInPage(data, known)
      : { keys: [], passwords: [] };
    return {
      keys: [...keys, ...newKeysInData(data, known)],
      passwords: passwords.filter(({ length }) => length >= SHORTEST_SECRET),
    };
  }

  /**
   * For what is only compared with what stands on a page. Nobody gets to see these, so they get no numbers, and
   * nothing is remembered.
   */
  async without<T>(data: T, page: string): Promise<T> {
    const { keys, passwords } = await this.#newOn(page);
    const values = [...keys.map(({ value }) => value), ...passwords];
    const news = values.filter((value) => !this.#known.has(value));
    const more = news.map((value) => ({ name: 'new', value, shown: this.unnamed.say(value) }));
    return hide(data, [...(await this.toHide()), ...more], (text) =>
      hideTokens(hideRandom(text, this.say), this.say),
    ).value;
  }

  /** The same for what was read by name. The name says what it is, like the words beside it on a page. */
  async hideRead(found: Found): Promise<Found> {
    const isPlain = (name: string, value: string) =>
      IS_ID.test(name) || /^(?:https?:)?\//.test(value);
    const all = [found.values, ...found.rows]
      .flatMap((row) => Object.entries(row))
      .flatMap(([name, value]) => (value && !isPlain(name, value) ? [{ name, value }] : []));
    await this.#keptNow();
    const named = this.#named();
    await this.number(
      all.flatMap(({ name, value }) =>
        newKeysIn(value, name.replaceAll('_', ' '), named).map((key) => ({
          ...{ ...key, from: [found.url] },
        })),
      ),
    );
    const quiet = <T extends string | null>(row: Record<string, T>): Record<string, T> =>
      Object.fromEntries(
        Object.entries(row).map(([name, value]) => [
          name,
          value && isPlain(name, value) ? value : this.quiet(value),
        ]),
      );
    const { title, missing } = this.quiet({ title: found.title, missing: found.missing });
    return {
      ...{ ...found, missing, values: quiet(found.values), rows: found.rows.map(quiet) },
      ...(title && { title }),
    };
  }

  /** The secrets in a file. Data is full of ids, so only what is sure to be one. */
  async numberInFile(text: string, from: string[]): Promise<void> {
    // In a long one there is always something called a key close by.
    await this.#keptNow();
    const known = mayHold(text, this.#named());
    const all = text.length > SMALL_FILE ? withShapeIn(text, known) : newKeysIn(text, '', known);
    await this.number(all.filter(({ isSure }) => isSure).map((key) => ({ ...key, from })));
  }

  /** What to put in the place of a token. Whoever hides the vault's secrets knows what those are called. */
  readonly say = (value: string): string =>
    this.#kept.has(value) || this.#known.has(value) ? value : this.unnamed.say(value);

  /** The agent says that these are only ids. What is sure to be a secret stays hidden all the same. */
  show(numbers: string[]): Unhidden[] {
    const all = numbers.map((number) => ({ number, ...this.#numbered(number) }));
    const secret = all.find(({ isSure }) => isSure);
    if (secret) {
      throw new MatchaError(
        'NOT_ALLOWED',
        `${secret.number} stays hidden: the page says that it is a secret. You can save it, and then use it by its name.`,
        { next: `secret save ${secret.number} <name>` },
      );
    }
    return all.map(({ number, value }) => {
      this.unnamed.forget(value);
      this.#known.add(value);
      return { number, value };
    });
  }

  async rememberPasswords(page: Page): Promise<void> {
    const read = async (frame: Frame) => {
      const fields = await frame.locator('input[type=password]').all();
      return Promise.all(
        fields.map(async (field) => {
          const value = await field.inputValue({ timeout: 500 }).catch(() => '');
          // Some sites show a new key in one that nobody can type in.
          const isTyped = value && (await field.isEditable({ timeout: 500 }).catch(() => true));
          if (isTyped) this.#passwords.add(value.trim());
          return value;
        }),
      );
    };
    // A page inside this one can be stuck for ever, and then it has nothing to read either.
    const all = await Promise.all(
      framesOf(page).map((frame) => soon(read(frame), FRAME_MS, []).catch(() => [])),
    );
    for (const value of all.flat()) if (value.length >= SHORTEST_SECRET) this.#typed.add(value);
  }

  /**
   * Presses a key. A secret in a field can only be changed as a whole: with a letter more or less, nobody
   * would know it any more, and what is left of it would show.
   */
  async press(tab: Tab, key: string, press: () => Promise<void>): Promise<void> {
    await this.#oneByOne(tab.page, async () => {
      if (WRITES.test(key) || SOMETIMES.test(key)) await this.#checkField(tab, key);
      await press();
    });
  }

  async #checkField(tab: Tab, key: string): Promise<void> {
    const known = [...(await this.#keptNow()), ...this.#filled().flat()];
    const field = await soon(writtenIn(tab.page), ACT_MS, undefined);
    if (field === undefined) {
      throw new MatchaError('NOT_DONE', 'The page is busy, so nothing was pressed.', {
        next: `look ${tab.id}`,
      });
    }
    if (!WRITES.test(key) && !field.also.includes(key)) return;
    const [name] = heldBy(field.text, known);
    if (!name) return;
    throw new MatchaError(
      'NOT_ALLOWED',
      `The field has [secret: ${name}] in it, and that can only be changed as a whole. To put something else there, or nothing: matcha type ${tab.id} <ref> "…"`,
      { next: `look ${tab.id}` },
    );
  }

  async #oneByOne<T>(page: Page, work: () => Promise<T>): Promise<T> {
    const before = this.#putting.get(page);
    const now = (async () => {
      await before?.catch(() => {});
      return work();
    })();
    this.#putting.set(page, now);
    return now;
  }

  async get(name: string): Promise<Secret> {
    const secret = await this.#find(name);
    if (secret) return secret;
    throw new MatchaError('NOT_FOUND', `There is no secret called ${name} here.`, {
      next: 'secrets',
    });
  }

  async #find(name: string): Promise<Secret | undefined> {
    return (await this.#options.secrets()).find((item) => item.name === name);
  }

  /** An agent that sees a sign-in page should not have to remember what is in the vault. */
  async hint(tab: Tab): Promise<void> {
    const address = tab.page.url();
    if (tab.hinted === address) return;
    tab.hinted = address;
    const logins = (await this.#options.secrets()).filter(
      ({ kind, sites }) => kind === 'login' && sites.some((site) => siteCovers(site, address)),
    );
    const [login, ...others] = logins;
    const sites = logins.flatMap((one) => one.sites);
    const asked = login && (await findAsked(tab.page, sites).catch(() => undefined));
    if (!login || !asked) return;
    const isPassword = 'asks' in asked ? asked.asks === 'password' : asked.hasPassword;
    if ('asks' in asked && asked.asks === 'new password') return;
    if (!isPassword && !SIGN_IN_PAGE.test(new URL(address).pathname)) return;
    if (others.length > 0) {
      const names = logins.map(({ name }) => name).join(', ');
      const command = commandIn(this.#options.name, `sign-in <one of them> ${tab.id}`);
      tab.notices.push(
        `You have ${logins.length} logins for this page: ${names}. To use one: matcha ${command}`,
      );
      return;
    }
    const command = commandIn(this.#options.name, `sign-in ${login.name} ${tab.id}`);
    tab.notices.push(`You have a login for this page: matcha ${command}`);
  }

  /**
   * Every value a page gets goes through here. Checks first, against the exact element that is
   * then filled. If the page changes in between, filling fails instead of landing somewhere
   * we did not check.
   */
  async preparePut(
    page: Page,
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
      return async () => {
        const fresh = await this.#freshCode(name, code);
        await this.#oneByOne(page, () => putCode(field, fresh));
      };
    }
    if (!value) {
      const { has } = secretInfo(secret);
      const other = has.includes('passkey') ? '--passkey' : '--code';
      throw new MatchaError('BAD_INPUT', `${name} has no password, only a ${has}. See ${other}.`);
    }
    // Otherwise a page could talk the agent into posting it as a comment.
    if (type !== 'password') {
      throw new MatchaError(
        'NOT_ALLOWED',
        kind === 'login'
          ? `${name} is a login. It only goes in password fields.`
          : `${name} is a key. On a page it only goes in password fields. For an API, use "request" or "exec".`,
      );
    }
    return () =>
      this.#oneByOne(page, async () => {
        this.#passwords.add(value);
        try {
          await field.fill(value, { timeout: ACT_MS });
        } catch {
          throw new MatchaError('BAD_INPUT', 'That is not a field that can be filled.');
        }
        if ((await field.inputValue()) !== value) {
          // The start of it is not known as a secret, so nothing would hide that.
          await field.fill('', { timeout: ACT_MS }).catch(() => {});
          throw new MatchaError('SITE_CHANGED', 'The field did not keep the full value.');
        }
      });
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

  /** The device answers for one login only, and only while this one thing is done. */
  async withPasskey(tab: Tab, name: string, work: () => Promise<void>): Promise<void> {
    const login = await this.#find(name);
    if (login) checkUse(login, [tab.page.url()]);
    if (login && login.kind !== 'login') {
      throw new MatchaError('BAD_INPUT', `${name} is a key for an API. Pick another name.`);
    }
    const touched = await (await tab.device).touch(login?.passkeys ?? [], async (answered) => {
      await work();
      await answered(PASSKEY_MS);
    });
    if (touched) await this.keepPasskey(name, login, touched);
    tab.notices.push(
      !touched
        ? NO_PASSKEY
        : touched.made
          ? `Made a passkey and saved it in ${name}.`
          : `Used the passkey of ${name}.`,
    );
  }

  async keepPasskey(name: string, login: Secret | undefined, touched: Touched): Promise<void> {
    const { passkey, username } = touched;
    await this.#options.keep({
      name,
      kind: 'login',
      sites: login?.sites ?? [passkey.site],
      ...(!login?.username && username && { username }),
      passkeys: [passkey],
    });
  }

  /** Keeps a secret that a site showed: one with a number, or what a thing on a page holds. */
  async save(
    tab: Tab | undefined,
    ref: string,
    how: As,
  ): Promise<SecretInfo & { letters: number }> {
    const { name, as, username, tags } = how;
    const { value, from } = isHidden(ref) ? this.#numbered(ref) : await shownAt(tab, ref);
    if (tab) await this.rememberPasswords(tab.page);
    // Keys can go in files. The value alone says nothing, or an agent could guess what is in one.
    if (as === 'key' && this.#passwords.has(value)) {
      throw new MatchaError(
        'NOT_ALLOWED',
        `${ref} is from a field to type a password in, so it can't become a key. It can be a login. If it is a key after all, a person can give it to you: matcha ask secret "…" --name ${name} --as key`,
        { next: `secret save ${tab ? `${tab.id} ` : ''}${ref} ${name} --as password` },
      );
    }
    const host = URL.parse(from[0] ?? '')?.host ?? '';
    if (from.length === 0) {
      throw new MatchaError(
        'NOT_ALLOWED',
        `Nobody can tell which site ${ref} belongs to. Look at the page that shows it, and then save it.`,
      );
    }
    if (!from.every((address) => siteCovers(host, address))) {
      throw new MatchaError(
        'NOT_ALLOWED',
        'A secret can only be saved from a secure page, and not from a box in it that belongs to another site.',
      );
    }
    if (as !== 'code' && (value.length < SHORTEST_SECRET || /\s/.test(value))) {
      throw new MatchaError(
        'BAD_INPUT',
        `${ref} does not hold just a secret: ${value.length} letters${/\s/.test(value) ? ', with spaces' : ''}.`,
      );
    }
    await this.#options.keep({
      name,
      kind: as === 'key' ? 'api_key' : 'login',
      // Keys are shown on one part of a site and used on another, like api.example.com.
      sites: [as === 'key' ? siteOf(host) : host],
      ...(username && { username }),
      ...(as === 'code' ? { code: readSeed(value) } : { value }),
      ...(tags && { tags }),
    });
    // From now on the vault knows it, so it is hidden by name.
    this.unnamed.forget(value);
    return { ...secretInfo(await this.get(name)), letters: value.length };
  }

  #numbered(name: string): Shown {
    const found = this.unnamed.find(name);
    if (found) return found;
    throw new MatchaError(
      'NOT_FOUND',
      `There is no ${name} any more. Look at the page again, or see if it is saved already.`,
      { next: 'secrets' },
    );
  }
}

/** What a thing on a page holds, and where that is. */
async function shownAt(tab: Tab | undefined, ref: string): Promise<Pick<Shown, 'value' | 'from'>> {
  if (!tab) {
    throw new MatchaError(
      'BAD_INPUT',
      `${ref} is not the number of something hidden, like h1. For something on a page, say the tab too, like: secret save t1 e3 my-key`,
    );
  }
  await tab.ready();
  const field = await tab.thing(ref);
  const from = await addressesOf(field);
  const link = await field.getAttribute('href');
  const shown = await field.inputValue().catch(() => field.textContent());
  return { value: (link?.startsWith('otpauth:') ? link : shown)?.trim() ?? '', from };
}

/** What is in the field that the next key goes to. That can be in a page inside the page. */
async function writtenIn(page: Page): Promise<Written> {
  for (let frame: Frame | null = page.mainFrame(); frame; ) {
    const found: JSHandle<Element | null> = await frame.evaluateHandle(() => {
      let at = document.activeElement;
      while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
      return at;
    });
    const field = found.asElement();
    frame = (await field?.contentFrame()) ?? null;
    const written = await field?.evaluate((at): Written => {
      const lines = ['Enter'];
      if (at instanceof HTMLTextAreaElement) return { text: at.value, also: lines };
      if (at instanceof HTMLInputElement) {
        return { text: at.value, also: at.type === 'number' ? ['ArrowUp', 'ArrowDown'] : [] };
      }
      const isText = at instanceof HTMLElement && at.isContentEditable;
      return { text: isText ? (at.textContent ?? '') : '', also: lines };
    });
    await found.dispose();
    if (!frame) return written ?? NOTHING;
  }
  return NOTHING;
}

/** Where an element lives: its own frame first, then every frame around it. */
export async function addressesOf(field: ElementHandle): Promise<string[]> {
  const addresses: string[] = [];
  for (let at = await field.ownerFrame(); at; at = at.parentFrame()) addresses.push(at.url());
  return addresses.length > 0 ? addresses : ['about:blank'];
}

/** The one rule for every secret: it only goes to its own sites. */
export function checkUse({ name, sites }: Secret, addresses: string[]): void {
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
