import { setTimeout as sleep } from 'node:timers/promises';
import type { Secret } from '@matcha/core';
import type { Locator, Page } from 'playwright-core';
import { type AskedField, findAsked, saysNo } from './fields.ts';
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
    | { why: 'missing' | 'refused' | 'new password'; asks: AskedField['asks'] }
    | { why: 'says no' }
    | undefined;
}

/**
 * Fills in what the page asks for, page after page, until it stops asking. Every proof is
 * tried once: sites lock accounts after a few wrong tries.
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
    const asked = await findAsked(page, login.sites);
    const isProven = did.some((step) => step !== 'user name');
    return asked?.asks === 'user name' && isProven ? undefined : asked;
  };

  await settle();
  if (answered && !(await usedPasskey(PASSKEY_MS))) {
    const button = page
      .getByRole('button', { name: PASSKEY_BUTTON })
      .or(page.getByRole('link', { name: PASSKEY_BUTTON }))
      .filter({ visible: true, hasNotText: NOT_SIGNING_IN });
    if (await clicked(button.first())) await usedPasskey(REACT_MS);
    else if ((await page.locator('input[autocomplete~=webauthn]').count()) > 0) {
      // This page asked when it opened, and there was nothing to answer with yet.
      await page.reload({ waitUntil: 'commit', timeout: SETTLE_MS }).catch(() => {});
      await settle();
      await usedPasskey(PASSKEY_MS);
    }
  }

  let asked = await next();
  while (asked) {
    const { asks, field, user, code } = asked;
    if (asks === 'new password') return { signed_in: false, did, stopped: { asks, why: asks } };
    if (did.includes(asks)) {
      // Never leave a password behind in a field that did not want it.
      if (asks === 'password') await field.fill('').catch(() => {});
      const stopped =
        code && !login.code
          ? ({ asks: 'code', why: 'missing' } as const)
          : ({ asks, why: 'refused' } as const);
      return { signed_in: false, did, stopped };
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
    }
    await submit(parts, field);
    asked = await reaction(asked, settle, next, () => usedPasskey(0));
  }
  if (did.length > 0) await usedPasskey(PASSKEY_MS);
  // Asking for nothing more is not a yes: some sites say no on a page of its own.
  if (did.length > 0 && (await saysNo(page))) {
    return { signed_in: false, did, stopped: { why: 'says no' } };
  }
  return { signed_in: did.some((step) => step !== 'user name'), did };
}

async function settled(loading: Loading): Promise<void> {
  await loading.settle(SETTLE_MS, QUIET);
  await loading.arrive(0);
}

/** Presses Enter. Some pages only listen to their button, so that is the second try. */
async function submit({ page, loading, requests }: Parts, field: AskedField['field']) {
  const before = requests();
  await loading.watch();
  await field.press('Enter', { noWaitAfter: true });
  await settled(loading);
  const nothingHappened =
    requests() === before &&
    (await field.evaluate((input) => input.value !== '').catch(() => false));
  if (!nothingHappened) return;
  const button = await field.evaluateHandle((input) =>
    input.form?.querySelector<HTMLElement>('button:not([type=button]), input[type=submit]'),
  );
  const own = button.asElement();
  if (own) await own.click({ timeout: CLICK_MS, noWaitAfter: true }).catch(() => {});
  else {
    const named = page.getByRole('button', { name: NEXT_BUTTON }).filter({ visible: true });
    await clicked(named.first());
  }
}

/** Waits until the page asks for something else, or clearly asks for the same thing again. */
async function reaction(
  before: AskedField,
  settle: () => Promise<unknown>,
  next: () => Promise<AskedField | undefined>,
  usedPasskey: () => Promise<boolean>,
): Promise<AskedField | undefined> {
  for (const deadline = Date.now() + REACT_MS; ; await sleep(250)) {
    await settle();
    await usedPasskey();
    const now = await next();
    if (now?.asks !== before.asks) return now;
    const isSameField = await before.field
      .evaluate((input) => input.isConnected)
      .catch(() => false);
    if (!isSameField || Date.now() > deadline) return now;
  }
}

const clicked = async (button: Locator) =>
  (await button.count().catch(() => 0)) > 0 &&
  button.click({ timeout: CLICK_MS, noWaitAfter: true }).then(
    () => true,
    () => false,
  );
