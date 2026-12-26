import { setTimeout as sleep } from 'node:timers/promises';
import {
  type CodeSeed,
  codeAt,
  readSeed,
  type Secret,
  SHORTEST_SECRET,
  secretInfo,
  type ToHide,
  turnAt,
} from '@matcha/core';
import { commandIn, MatchaError, type SecretInfo, siteCovers, siteOf } from '@matcha/protocol';
import type { BrowserContext, ElementHandle, Frame, Page } from 'playwright-core';
import { findAsked } from './fields.ts';
import { ACT_MS } from './hands.ts';
import { FRAME_MS, framesOf, soon } from './loading.ts';
import type { Touched } from './passkeys.ts';
import type { Tab } from './tab.ts';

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
  /** The secrets this environment may use. */
  secrets: () => Promise<Secret[]>;
  /** All that the vault wants hidden. */
  toHide: () => Promise<ToHide[]>;
  keep: (secret: Secret) => Promise<void>;
}

/** Everything that touches a secret's value: what may never show, and where each one may go. */
export class Secrets {
  readonly #options: Options;
  readonly #typed = new Set<string>();
  /** One-time codes that were filled in, and when to stop hiding them. */
  readonly #codes = new Map<string, number>();
  /** The last turn each login used a code for. Sites take a code only once. */
  readonly #turns = new Map<string, number>();

  constructor(options: Options) {
    this.#options = options;
  }

  /**
   * The vault's secrets, and some it doesn't know: passwords someone typed, and login cookies.
   * HttpOnly is how a site says that not even its own pages may read a cookie.
   */
  async toHide(): Promise<ToHide[]> {
    const typed = [...this.#typed].map((value) => ({ name: 'typed password', value }));
    for (const [code, until] of this.#codes) if (until < Date.now()) this.#codes.delete(code);
    const codes = [...this.#codes.keys()].map((value) => ({ name: 'one-time code', value }));
    const cookies = (await this.#options.context.cookies().catch(() => []))
      .filter(({ httpOnly, value }) => httpOnly && value.length >= 16)
      .map(({ name, value }) => ({ name: `cookie ${name}`, value }));
    const secrets = await this.#options.toHide();
    return [...secrets, ...codes, ...cookies, ...typed];
  }

  async rememberPasswords(page: Page): Promise<void> {
    const read = async (frame: Frame) => {
      const fields = await frame.locator('input[type=password]').all();
      return Promise.all(fields.map((field) => field.inputValue({ timeout: 500 }).catch(() => '')));
    };
    // A page inside this one can be stuck for ever, and then it has nothing to read either.
    const all = await Promise.all(
      framesOf(page).map((frame) => soon(read(frame), FRAME_MS, []).catch(() => [])),
    );
    for (const value of all.flat()) if (value.length >= SHORTEST_SECRET) this.#typed.add(value);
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
    const login = (await this.#options.secrets()).find(
      ({ kind, sites }) => kind === 'login' && sites.some((site) => siteCovers(site, address)),
    );
    const asked = login && (await findAsked(tab.page, login.sites).catch(() => undefined));
    const isSignIn = asked?.asks === 'password' || SIGN_IN_PAGE.test(new URL(address).pathname);
    if (login && asked && asked.asks !== 'new password' && isSignIn) {
      const command = commandIn(this.#options.name, `sign-in ${login.name} ${tab.id}`);
      tab.notices.push(`You have a login for this page: matcha ${command}`);
    }
  }

  /**
   * Every value a page gets goes through here. Checks first, against the exact element that is
   * then filled. If the page changes in between, filling fails instead of landing somewhere
   * we did not check.
   */
  async preparePut(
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
    // Otherwise a page could talk the agent into posting it as a comment.
    if (type !== 'password') {
      throw new MatchaError(
        'NOT_ALLOWED',
        kind === 'login'
          ? `${name} is a login. It only goes in password fields.`
          : `${name} is a key. On a page it only goes in password fields. For an API, use "request" or "exec".`,
      );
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
        ? 'The page did not ask for a passkey.'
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

  /** Reads a secret off the page and keeps it. Only its length comes back. */
  async save(
    tab: Tab,
    ref: string,
    { name, as, username }: { name: string; as: 'key' | 'password' | 'code'; username?: string },
  ): Promise<SecretInfo & { letters: number }> {
    await tab.ready();
    const field = await tab.hold(ref);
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
    await this.#options.keep({
      name,
      kind: as === 'key' ? 'api_key' : 'login',
      // Keys are shown on one part of a site and used on another, like api.example.com.
      sites: [as === 'key' ? siteOf(host) : host],
      ...(username && { username }),
      ...(as === 'code' ? { code: readSeed(value) } : { value }),
    });
    // From now on the vault knows it, so it is hidden by name.
    tab.isPrivate = false;
    return { ...secretInfo(await this.get(name)), letters: value.length };
  }
}

/** Where an element lives: its own frame first, then every frame around it. */
async function addressesOf(field: ElementHandle): Promise<string[]> {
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
