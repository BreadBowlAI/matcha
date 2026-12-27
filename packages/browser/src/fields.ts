/// <reference lib="dom" />
// Some functions in this package run inside the page.
import { siteCovers } from '@matcha/protocol';
import type { ElementHandle, Frame, Locator, Page } from 'playwright-core';

/** What a page can ask for when you sign in, in the words an agent reads. */
export type Asked = 'user name' | 'password' | 'new password' | 'code';

/** What a field says about itself. */
export interface Facts {
  type: string;
  autocomplete: string;
  /** Its name, id, label and hint together. */
  words: string;
  /** Can be seen and filled in. */
  usable: boolean;
  /** Which form on the page it is in. -1 is none. */
  form: number;
  /** What people see next to it. */
  label?: string;
  /** Something is in there already. */
  filled?: boolean;
  /** The form can't be sent without it. */
  required?: boolean;
  /** What the buttons say that send its form. */
  button?: string;
}

/** What the title, the headings and the address of a page say that it is for. */
export interface About {
  isIn: boolean;
  isUp: boolean;
  /** Something was given to this site just now, so it may ask for more. */
  isAfter?: boolean;
}

export interface AskedField {
  asks: Asked;
  field: ElementHandle<HTMLInputElement>;
  /** The fields for the user name and the code, when the password's form has them too. */
  user?: ElementHandle<HTMLInputElement> | undefined;
  code?: ElementHandle<HTMLInputElement> | undefined;
  /** The form may be sent without that code. */
  isSpare?: boolean | undefined;
}

const CODE =
  /\b(otp|totp|2fa|mfa|two.?factor)|one.?time|verification.?code|authenticat\w*.?(app|code)|(auth|login|sign.?in).?code|\d.?digit.{0,12}code/;
/** It can also be the one on the back of a card, or for a party. After a password it is not. */
const MAYBE_CODE = /(security|access|confirmation).?code|enter (the|your) code/;
/** Hidden while you type, like a password. But the password does not go in there. */
const NO_PASSWORD = /\b(pin|cvv|cvc|card|memorable|answer)\b/;
const USER = /user|e.?mail|log.?in|account|identifier|phone|mobile|member/;
const OTHER =
  /search|coupon|promo|subscri|newsletter|first.?name|last.?name|full.?name|company|organi[sz]ation|workspace|tenant|domain/;
const SEARCH = /search|^q\b/;
const OPTIONAL = /optional|\bif (you|it|enabled|set|any)/;
const SIGN_IN = /\b(log.?in|sign.?in|log.?on|sign.?on|sso|authenticat\w*|identify)\b/i;
const SIGN_UP =
  /\b(sign.?up|create|register|registration|join|get.?started|subscribe|start (your )?free|try (it )?free)\b/i;
const TYPED = ['text', 'email', 'tel', 'number', 'url', 'password', ''];

/** What a field is for. Sites that say so in `autocomplete` are believed first. */
export function kindOf({ type, autocomplete, words }: Facts, isAfter = false) {
  const text = words.toLowerCase();
  const says = autocomplete.toLowerCase().split(/\s+/);
  const isCode = CODE.test(text) || (isAfter && MAYBE_CODE.test(text));
  if (says.includes('one-time-code')) return 'code';
  if (says.includes('new-password')) return 'new password';
  if (type === 'password') {
    if (/pass.?(word|wd|phrase)/.test(text) || says.includes('current-password')) return 'password';
    if (isCode) return 'code';
    return NO_PASSWORD.test(text) ? undefined : 'password';
  }
  if (!TYPED.includes(type)) return undefined;
  if (says.includes('username') || says.includes('email')) return 'user name';
  if (isCode) return 'code';
  if (OTHER.test(text)) return undefined;
  return type === 'email' || USER.test(text) ? 'user name' : undefined;
}

/** These are all the empty fields. Not all of them say what they are for. */
export interface Unclear {
  unclear: string[];
  /** One of them is for a password. */
  hasPassword?: boolean;
}

type Picked = { asks: Asked; at: number; user?: number; code?: number; isSpare?: true };

/** Picks what a page asks for right now, out of all its fields. It has to be plain what each one is. */
export function pick(
  facts: Facts[],
  about: About = { isIn: true, isUp: false },
): Picked | Unclear | undefined {
  const picked = pickAny(facts, about);
  if (!picked || picked.asks === 'new password') return picked;
  const { button = '' } = facts[picked.at] ?? {};
  // Its own button knows best what a form is for.
  const isIn = SIGN_IN.test(button) || (about.isIn && !SIGN_UP.test(button));
  if (!isIn && (SIGN_UP.test(button) || about.isUp)) {
    // A letter in the mail is not worth a warning. A password is.
    return picked.asks === 'password' ? { asks: 'new password', at: picked.at } : undefined;
  }
  // Many pages have a field for an email address, and most of them are for something else.
  const says = facts[picked.at]?.autocomplete.toLowerCase() ?? '';
  const isSaid = isIn || about.isAfter || /username|webauthn/.test(says);
  if (picked.asks === 'user name' && !isSaid) return undefined;
  const known = [picked.at, picked.user, picked.code];
  const left = facts.filter((_, at) => !known.includes(at) && isNeeded(facts, at, picked));
  if (left.length === 0) return picked;
  const all = facts.filter((one, at) => known.includes(at) || left.includes(one));
  const names = all.map(({ label, words }) => label || words || 'a field without a name');
  return { unclear: names, ...(picked.asks === 'password' && { hasPassword: true }) };
}

/** Would its form be sent without something that it asks for? */
function isNeeded(facts: Facts[], at: number, { asks, at: main }: Picked): boolean {
  const { form, type, usable, filled, required, words } = facts[at] as Facts;
  if (!usable || filled || form !== facts[main]?.form) return false;
  const text = words.toLowerCase();
  if (type === 'search' || SEARCH.test(text) || (OPTIONAL.test(text) && !required)) return false;
  if (!TYPED.includes(type)) return type === 'checkbox' && required === true;
  // Without a form, nobody can tell what belongs together. What comes before the password does.
  return form >= 0 || (asks === 'password' && at < main);
}

function pickAny(facts: Facts[], { isAfter }: About): Picked | undefined {
  const kinds = facts.map((field) => (field.usable ? kindOf(field, isAfter) : undefined));
  const isPassword = (kind?: Asked) => kind === 'password' || kind === 'new password';
  // Two passwords in one form is how you make an account, or change a password. Some pages
  // have a form for that next to the one for signing in.
  const at = kinds.findIndex(
    (kind, index) =>
      kind === 'password' &&
      kinds.every(
        (other, there) =>
          there === index || !isPassword(other) || facts[there]?.form !== facts[index]?.form,
      ),
  );
  const fresh = at < 0 ? kinds.findLastIndex(isPassword) : -1;
  if (fresh >= 0) return { asks: 'new password', at: fresh };
  if (at >= 0) {
    const before = facts.slice(0, at).map((field, index) => ({ field, kind: kinds[index], index }));
    const user =
      before.findLast(({ kind }) => kind === 'user name') ??
      // Nobody says what it is, and it is right where the user name goes.
      before.findLast(
        ({ field }) =>
          field.usable &&
          !field.label &&
          field.form === facts[at]?.form &&
          field.type === 'text' &&
          !OTHER.test(field.words.toLowerCase()),
      );
    const code = kinds.findIndex(
      (kind, index) => kind === 'code' && facts[index]?.form === facts[at]?.form,
    );
    const isSpare = OPTIONAL.test(facts[code]?.words.toLowerCase() ?? '');
    return {
      ...{ asks: 'password', at, ...(user && { user: user.index }) },
      ...(code >= 0 && { code, ...(isSpare && { isSpare }) }),
    };
  }
  const code = kinds.indexOf('code');
  if (code >= 0) return { asks: 'code', at: code };
  const user = kinds.indexOf('user name');
  return user >= 0 ? { asks: 'user name', at: user } : undefined;
}

/** True when this frame, and every page around it, belongs to one of the sites. */
export function isOn(frame: Frame, sites: string[]): boolean {
  for (let at: Frame | null = frame; at; at = at.parentFrame()) {
    const address = at.url();
    if (!sites.some((site) => siteCovers(site, address))) return false;
  }
  return true;
}

/**
 * What the page asks for now. Looks only in frames that belong to the login's own sites. `isAfter` is
 * for when it was given something already.
 */
export async function findAsked(
  page: Page,
  sites: string[],
  isAfter = false,
): Promise<AskedField | Unclear | undefined> {
  const found: AskedField[] = [];
  let unclear: Unclear | undefined;
  const about = { ...(await aboutOf(page)), isAfter };
  for (const frame of page.frames().filter((item) => isOn(item, sites))) {
    const inputs = frame.locator('input');
    const facts = await inputs.evaluateAll(readFacts).catch(() => []);
    const picked = pick(facts, about);
    if (!picked) continue;
    if ('unclear' in picked) {
      unclear ??= picked;
      continue;
    }
    const hold = (at = -1) =>
      at < 0
        ? undefined
        : (inputs
            .nth(at)
            .elementHandle({ timeout: 1000 })
            .catch(() => undefined) as Promise<ElementHandle<HTMLInputElement> | undefined>);
    const [field, user, code] = await Promise.all(
      [picked.at, picked.user, picked.code].map((at) => hold(at)),
    );
    if (field) found.push({ asks: picked.asks, field, user, code, isSpare: picked.isSpare });
  }
  const order: Asked[] = ['password', 'new password', 'code', 'user name'];
  return found.sort((a, b) => order.indexOf(a.asks) - order.indexOf(b.asks))[0] ?? unclear;
}

/** Its title, and what it says in large letters. */
async function loudOf(page: Page): Promise<string[]> {
  const loud = await page
    .locator('h1, h2, h3, [role=alert]')
    .filter({ visible: true })
    .allInnerTexts()
    .catch(() => []);
  return [await page.title().catch(() => ''), ...loud];
}

async function aboutOf(page: Page): Promise<About> {
  const { pathname = '', host = '' } = URL.parse(page.url()) ?? {};
  const says = [...(await loudOf(page)), ...pathname.split('/'), host.split('.')[0] ?? ''];
  return {
    isIn: says.some((one) => SIGN_IN.test(one)),
    isUp: says.some((one) => SIGN_UP.test(one)),
  };
}

const NO =
  /(log.?in|sign.?in|logged|authenticat|password|credential|user.?name|code).{0,40}(fail|incorrect|invalid|wrong|unsuccessful|denied|not match|expired)|(fail|incorrect|invalid|wrong|unsuccessful|unable|could ?n.t|not successful).{0,40}(log|sign|authenticat|password|credential|user.?name|code)/i;

/** True when the page's title, a heading or an alert says that signing in did not work. */
export const saysNo = async (page: Page): Promise<boolean> =>
  (await loudOf(page)).some((text) => NO.test(text));

const WAITS =
  /(check|open) your (e.?mail|inbox|phone|messages|authenticator|app)|we('ve| have)? (just )?(sent|texted|emailed)|(approve|confirm) (it|this|the|your|that)|(verify|confirm) (it.?s|that|your|you)|something went wrong|try again|too many|unusual (activity|sign|log)|captcha|are you (a )?(human|robot)/i;
/** Letters. A page that only wants one more thing says little else. */
const SHORT_PAGE = 1_500;

/** The line that says that it wants something else first, like a look at your phone. */
export async function waitsFor(page: Page): Promise<string | undefined> {
  const text = await page
    .locator('body')
    .innerText({ timeout: 1000 })
    .catch(() => '');
  const all = [...(await loudOf(page)), ...(text.length < SHORT_PAGE ? text.split('\n') : [])];
  return all
    .find((one) => WAITS.test(one))
    ?.replaceAll(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

const SIGN_OUT = /^\W*(sign|log).?(out|off)\b/i;
const STILL_OUT = /^\W*(sign|log).?(in|on)\W*$/i;
/** Where sites have people who are not in yet. */
const ON_THE_WAY =
  /log.?in|sign.?(in|on)|\bauth|\bsso\b|session|challenge|checkpoint|verif|two.?factor|2fa|mfa|\botp\b|password|captcha/i;

/**
 * What a page has only for who is in: a way out, their name, or another place than the one to sign in.
 * Not one that still offers to sign you in.
 */
export async function showsIn(page: Page, from: string, username?: string): Promise<boolean> {
  const has = async (what: Locator) => (await what.count().catch(() => 0)) > 0;
  const press = (name: RegExp) =>
    page.getByRole('button', { name }).or(page.getByRole('link', { name }));
  if (await has(press(SIGN_OUT).or(page.getByRole('menuitem', { name: SIGN_OUT })))) return true;
  if (await has(press(STILL_OUT))) return false;
  const [before, now] = [new URL(from), new URL(page.url())];
  const isElsewhere = before.host + before.pathname !== now.host + now.pathname;
  if (isElsewhere && !ON_THE_WAY.test(now.host.split('.')[0] + now.pathname)) return true;
  if (!username) return false;
  return has(page.getByText(username, { exact: true }).filter({ visible: true }));
}

/** Runs inside the page. */
function readFacts(inputs: (Element | SVGElement)[]): Facts[] {
  const forms = [...document.forms];
  const nameOf = (one: Element) =>
    one.ariaLabel || (one as HTMLInputElement).value || one.textContent || '';
  const buttons = forms.map((form) =>
    [...form.elements]
      .filter((one) =>
        one.matches('button:not([type=button]):not([type=reset]), input[type=submit]'),
      )
      .map(nameOf)
      .join(' ')
      .trim(),
  );
  return (inputs as HTMLInputElement[]).map((input) => {
    const box = input.getBoundingClientRect();
    const seen = input.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const named = (input.getAttribute('aria-labelledby') ?? '')
      .split(/\s+/)
      .map((id) => (id && document.getElementById(id)?.textContent) || '');
    const labels = [...(input.labels ?? [])].map((label) => label.textContent);
    const form = input.form ? forms.indexOf(input.form) : -1;
    const isTicked = input.type === 'checkbox' && input.checked;
    const shown = [...labels, ...named, input.ariaLabel, input.placeholder].find((one) =>
      one?.trim(),
    );
    return {
      type: input.type,
      autocomplete: input.getAttribute('autocomplete') ?? '',
      words: [input.name, input.id, input.placeholder, input.ariaLabel, ...labels, ...named]
        .filter(Boolean)
        .join(' '),
      usable: seen && box.width > 4 && box.height > 4 && !input.disabled && !input.readOnly,
      form,
      label: (shown ?? '').replaceAll(/\s+/g, ' ').trim().slice(0, 60),
      filled: input.type === 'checkbox' ? isTicked : input.value !== '',
      required: input.required,
      button: buttons[form] ?? '',
    };
  });
}
