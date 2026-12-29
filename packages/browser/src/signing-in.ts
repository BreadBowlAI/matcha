import { setTimeout as sleep } from 'node:timers/promises';
import type { Secret, SignedIn } from '@matcha/core';
import { inQuotes } from '@matcha/protocol';
import type { Locator, Page } from 'playwright-core';
import { type AskedField, findAsked, saysNo, showsIn, type Unclear, waitsFor } from './fields.ts';
import { click, pressEnter } from './hands.ts';
import type { Loading } from './loading.ts';

/** How long a site may think about what it was given. */
const REACT_MS = 8_000;
const SETTLE_MS = 10_000;
const CLICK_MS = 2_000;
/** Reading a sign-in page too early costs a try, and there are only a few. */
const QUIET = { quiet: 300, fromNow: true };
/** A page that knows about passkeys asks for one as soon as it is there. */
const PASSKEY_MS = 1_500;
/** Like "Sign in with a passkey", or only "Passkey". Not "passkeys.dev". */
export const PASSKEY_BUTTON =
  /^(?=.*(pass.?key|security key|fingerprint))(.*\b(sign|log|login|use|try|continue|with)\b|\s*pass.?keys?\s*$)/i;
/** The same words are on buttons for setting one up, and on links about them. */
export const NOT_SIGNING_IN =
  /make|create|add|register|sign.?up|set.?up|new|learn|what|how|remove|delete|manage/i;
const NEXT_BUTTON = /^\s*(sign.?in|log.?in|next|continue|submit|verify|confirm)\s*$/i;

interface Parts {
  page: Page;
  loading: Loading;
  login: Secret;
  /** Puts a value in a field, with every check a secret needs. */
  put: (field: AskedField['field'], what: 'password' | 'code') => Promise<void>;
  /** Changes whenever the page asks its site for something. */
  requests: () => unknown;
  /** Says whether the login's passkey was used. Only there when the login has one. */
  answered?: ((ms: number) => Promise<boolean>) | undefined;
}

export interface Progress {
  signed_in: boolean;
  did: string[];
  /** Why it stopped, and what the page wants. */
  stopped?:
    | { why: 'missing' | 'refused' | 'new password' | 'no button'; asks: AskedField['asks'] }
    | { why: 'unclear'; fields: string[] }
    | { why: 'waits'; says: string }
    | { why: 'says no' }
    | { why: 'not shown' }
    | undefined;
}

/**
 * Fills in what the page asks for, page after page, until it stops asking. Every proof is
 * tried once: sites lock accounts after a few wrong tries. It goes on only while the page says plainly
 * what it wants. Anything else is for the agent, or for the manifest of the site.
 */
export async function signIn(parts: Parts): Promise<Progress> {
  const { page, loading, login, answered } = parts;
  const did: string[] = [];
  const settle = () => settled(loading);
  const usedPasskey = async (ms: number) => {
    if (did.includes('passkey') || !(await answered?.(ms))) return false;
    did.push('passkey');
    await settle();
    return true;
  };
  /** Once a password was taken, an email field is a newsletter, not a question. */
  const next = async () => {
    const asked = await findAsked(page, login.sites, did.length > 0);
    const isProven = did.some((step) => step !== 'user name');
    return asked && 'asks' in asked && asked.asks === 'user name' && isProven ? undefined : asked;
  };

  await settle();
  const start = page.url();
  if (answered && !(await usedPasskey(PASSKEY_MS))) {
    const button = page
      .getByRole('button', { name: PASSKEY_BUTTON })
      .or(page.getByRole('link', { name: PASSKEY_BUTTON }))
      .filter({ visible: true, hasNotText: NOT_SIGNING_IN });
    if (await clicked(button)) await usedPasskey(REACT_MS);
    else if ((await page.locator('input[autocomplete~=webauthn]').count()) > 0) {
      // This page asked when it opened, and there was nothing to answer with yet.
      await page.reload({ waitUntil: 'commit', timeout: SETTLE_MS }).catch(() => {});
      await settle();
      await usedPasskey(PASSKEY_MS);
    }
  }

  let asked = await next();
  while (asked) {
    if ('unclear' in asked) {
      return { signed_in: false, did, stopped: { why: 'unclear', fields: asked.unclear } };
    }
    const { asks, field, user, code, isSpare } = asked;
    if (asks === 'new password') return { signed_in: false, did, stopped: { asks, why: asks } };
    if (did.includes(asks)) {
      // Never leave a password behind in a field that did not want it.
      if (asks === 'password') await field.fill('').catch(() => {});
      return { signed_in: false, did, stopped: { asks, why: 'refused' } };
    }
    if (user && login.username && !did.includes('user name')) {
      await user.fill(login.username);
      did.push('user name');
    }
    if (asks === 'user name' && login.username) await field.fill(login.username);
    else if (asks === 'password' && login.value) await parts.put(field, asks);
    else if (asks === 'code' && login.code) await parts.put(field, asks);
    else return { signed_in: false, did, stopped: { asks, why: 'missing' } };
    did.push(asks);
    if (code && login.code) {
      await parts.put(code, 'code');
      did.push('code');
    } else if (code && !isSpare) {
      // Sending it without the code would only cost a try.
      return { signed_in: false, did, stopped: { asks: 'code', why: 'missing' } };
    }
    if (!(await submit(parts, field))) {
      return { signed_in: false, did, stopped: { asks, why: 'no button' } };
    }
    asked = await reaction(asked, settle, next, () => usedPasskey(0));
  }
  if (did.length > 0) await usedPasskey(PASSKEY_MS);
  if (!did.some((step) => step !== 'user name')) return { signed_in: false, did };
  const stopped = await whyNotIn(page, start, login.username);
  return { signed_in: !stopped, did, stopped };
}

/** After everything was filled in. That a page asks for nothing more is not a yes. */
export async function whyNotIn(
  page: Page,
  start: string,
  username?: string,
): Promise<Progress['stopped']> {
  if (await saysNo(page)) return { why: 'says no' };
  const says = await waitsFor(page);
  if (says) return { why: 'waits', says };
  return (await showsIn(page, start, username)) ? undefined : { why: 'not shown' };
}

async function settled(loading: Loading): Promise<void> {
  await loading.settle(SETTLE_MS, QUIET);
  await loading.arrive(0);
}

/**
 * Presses Enter. Some pages only listen to their button, so that is the second try. False, when nobody
 * could tell which button that is.
 */
async function submit(
  { page, loading, requests }: Parts,
  field: AskedField['field'],
): Promise<boolean> {
  const before = requests();
  await loading.watch();
  await pressEnter(page, field);
  await settled(loading);
  const nothingHappened =
    requests() === before &&
    (await field.evaluate((input) => input.value !== '').catch(() => false));
  if (!nothingHappened) return true;
  const button = await field.evaluateHandle((input) => {
    const all = input.form?.querySelectorAll<HTMLElement>(
      'button:not([type=button]):not([type=reset]), input[type=submit]',
    );
    return all?.length === 1 ? all[0] : undefined;
  });
  const own = button.asElement();
  if (own) return click(own, CLICK_MS).then(yes, no);
  return clicked(page.getByRole('button', { name: NEXT_BUTTON }).filter({ visible: true }));
}
const yes = () => true;
const no = () => false;

/** Waits until the page asks for something else, or clearly asks for the same thing again. */
async function reaction(
  before: AskedField,
  settle: () => Promise<unknown>,
  next: () => Promise<AskedField | Unclear | undefined>,
  usedPasskey: () => Promise<boolean>,
): Promise<AskedField | Unclear | undefined> {
  for (const deadline = Date.now() + REACT_MS; ; await sleep(250)) {
    await settle();
    await usedPasskey();
    const now = await next();
    if (!now || 'unclear' in now || now.asks !== before.asks) return now;
    const isSameField = await before.field
      .evaluate((input) => input.isConnected)
      .catch(() => false);
    if (!isSameField || Date.now() > deadline) return now;
  }
}

/** Presses it, if there is one, and no other that is called something else. */
async function clicked(button: Locator): Promise<boolean> {
  const names = await button.allInnerTexts().catch(() => []);
  if (new Set(names.map((name) => name.trim())).size !== 1) return false;
  return click(button.first(), CLICK_MS).then(yes, no);
}

/** Someone finds out how it goes here, and nobody should have to do that twice. */
const WRITE = ' Then write down how: matcha docs sign-in';

/** What happened when signing in did not work out, and the best thing to do about it. */
export function explain(
  { name, sites }: Secret,
  tab: string,
  did: string[],
  stopped: Progress['stopped'],
): Pick<SignedIn, 'problem' | 'next'> {
  if (!stopped && did.length === 0) {
    return {
      problem:
        'Nothing here clearly asks for a login. Maybe you are signed in already, or this is not the page to sign in.',
    };
  }
  if (!stopped) {
    if (did.some((step) => step !== 'user name')) return {};
    return { problem: `The page took the user name of ${name}, but then asked for nothing.` };
  }
  if (stopped.why === 'new password') {
    return { problem: 'This page is for making an account or a new password, not for signing in.' };
  }
  const look = `look ${tab} --actions`;
  if (stopped.why === 'unclear') {
    const fields = stopped.fields.map(inQuotes).join(', ');
    return {
      problem: `This page asks for ${fields}, and it does not say plainly what goes where. So nothing was filled in there. Do it yourself, field by field.${WRITE}`,
      next: look,
    };
  }
  if (stopped.why === 'no button') {
    return {
      problem: `The ${stopped.asks} is filled in, but Enter does nothing here, and it is not clear which button goes on. Press the right one.${WRITE}`,
      next: look,
    };
  }
  if (stopped.why === 'waits') {
    return {
      problem: `The page took it, but wants something else first. It says: ${JSON.stringify(stopped.says)}`,
      next: `ask help "Finish signing in to ${name}" --tab ${tab} --live`,
    };
  }
  if (stopped.why === 'not shown') {
    return {
      problem: `The page took it and asks for nothing more, but nothing here shows that you are in. Look at it before you go on. Do not sign in again just for that: sites lock accounts.`,
      next: `look ${tab}`,
    };
  }
  if (stopped.why === 'says no' || stopped.why === 'refused') {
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
    code: `ask help "Type the code for ${name}" --tab ${tab} --live`,
    password: `ask secret "The password for ${name}" --name ${name} --site ${sites[0]}`,
    'user name': look,
  };
  return { problem: `The page asks for a ${asks}, and ${name} has none.`, next: next[asks] };
}
