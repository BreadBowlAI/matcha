/// <reference lib="dom" />
// Some functions in this package run inside the page.
import { siteCovers } from '@matcha/protocol';
import type { ElementHandle, Frame, Page } from 'playwright-core';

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
  /** Which form on the page it is in. */
  form: number;
}

export interface AskedField {
  asks: Asked;
  field: ElementHandle<HTMLInputElement>;
  /** The user name's field, when it is on the same page. */
  user?: ElementHandle<HTMLInputElement> | undefined;
}

const CODE =
  /\b(otp|totp|2fa|mfa|two.?factor)|one.?time|verification.?code|authenticat\w*.?(app|code)|(auth|security|access|login|backup).?code|\d.?digit/;
const USER = /user|e.?mail|log.?in|account|identifier|phone|mobile|member/;
const OTHER = /search|coupon|promo|subscri|newsletter|first.?name|last.?name|full.?name|company/;

/** What a field is for. Sites that say so in `autocomplete` are believed first. */
export function kindOf({ type, autocomplete, words }: Omit<Facts, 'usable' | 'form'>) {
  const text = words.toLowerCase();
  const says = autocomplete.toLowerCase().split(/\s+/);
  if (says.includes('one-time-code')) return 'code';
  if (says.includes('new-password')) return 'new password';
  if (type === 'password') return CODE.test(text) && !/pass.?word/.test(text) ? 'code' : 'password';
  if (!['text', 'email', 'tel', 'number', 'url', ''].includes(type)) return undefined;
  if (says.includes('username') || says.includes('email')) return 'user name';
  if (CODE.test(text)) return 'code';
  if (OTHER.test(text)) return undefined;
  return type === 'email' || USER.test(text) ? 'user name' : undefined;
}

/** Picks what a page asks for right now, out of all its fields. */
export function pick(facts: Facts[]): { asks: Asked; at: number; user?: number } | undefined {
  const kinds = facts.map((field) => (field.usable ? kindOf(field) : undefined));
  const fresh = kinds.indexOf('new password');
  const at = kinds.indexOf('password');
  // Two passwords on one page is how you make an account, or change a password.
  if (fresh >= 0 || (at >= 0 && at !== kinds.lastIndexOf('password'))) {
    return { asks: 'new password', at: Math.max(fresh, at) };
  }
  if (at >= 0) {
    const before = facts.slice(0, at).map((field, index) => ({ field, kind: kinds[index], index }));
    const user =
      before.findLast(({ kind }) => kind === 'user name') ??
      before.findLast(
        ({ field }) =>
          field.usable && field.form === facts[at]?.form && ['text', 'email'].includes(field.type),
      );
    return { asks: 'password', at, ...(user && { user: user.index }) };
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

/** What the page asks for now. Looks only in frames that belong to the login's own sites. */
export async function findAsked(page: Page, sites: string[]): Promise<AskedField | undefined> {
  const found: AskedField[] = [];
  for (const frame of page.frames().filter((item) => isOn(item, sites))) {
    const inputs = frame.locator('input');
    const facts = await inputs.evaluateAll(readFacts).catch(() => []);
    const picked = pick(facts);
    if (!picked) continue;
    const hold = (at: number) =>
      inputs
        .nth(at)
        .elementHandle({ timeout: 1000 })
        .catch(() => null) as Promise<ElementHandle<HTMLInputElement> | null>;
    const field = await hold(picked.at);
    const user = picked.user === undefined ? undefined : await hold(picked.user);
    if (field) found.push({ asks: picked.asks, field, ...(user && { user }) });
  }
  const order: Asked[] = ['password', 'new password', 'code', 'user name'];
  return found.sort((a, b) => order.indexOf(a.asks) - order.indexOf(b.asks))[0];
}

/** Runs inside the page. */
function readFacts(inputs: (Element | SVGElement)[]): Facts[] {
  const forms = [...document.forms];
  return (inputs as HTMLInputElement[]).map((input) => {
    const box = input.getBoundingClientRect();
    const seen = input.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const named = (input.getAttribute('aria-labelledby') ?? '')
      .split(/\s+/)
      .map((id) => (id && document.getElementById(id)?.textContent) || '');
    const labels = [...(input.labels ?? [])].map((label) => label.textContent);
    return {
      type: input.type,
      autocomplete: input.getAttribute('autocomplete') ?? '',
      words: [input.name, input.id, input.placeholder, input.ariaLabel, ...labels, ...named]
        .filter(Boolean)
        .join(' '),
      usable: seen && box.width > 4 && box.height > 4 && !input.disabled && !input.readOnly,
      form: input.form ? forms.indexOf(input.form) : -1,
    };
  });
}
