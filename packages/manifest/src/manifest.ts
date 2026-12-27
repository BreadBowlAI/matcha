import { isSharedSuffix, type Thing } from '@matcha/protocol';
import type { Shortcut } from './shortcuts.ts';

/** One line of a manifest: hide this, there. */
export interface Rule {
  hide: Thing;
  /** Only images in a link to an address like this one: "/in/*". */
  linksTo?: string;
  /** What the manifest calls it, like photo. */
  name?: string;
}

/** What a manifest says. It is plain data, so it can be checked, compared and sent anywhere. */
export interface Manifest extends Hides {
  shortcuts: Shortcut[];
  /** The ways to sign in, the best one first. The only one has no name. */
  signIn: Shortcut[];
  /** The ways to make an account. */
  signUp: Shortcut[];
}

/** What it hides. The browser needs no more than this part. */
export interface Hides {
  /** Like linkedin.com. Everything below it counts too. */
  site: string;
  everywhere: Rule[];
  pages: Page[];
}

export interface Page {
  /** Like /in/{person}. */
  address: string;
  rules: Rule[];
}

/** A rule, and whose it is. */
export interface RuleOf extends Rule {
  site: string;
}

/** All that holds for a page at this address. */
export function rulesAt({ site, everywhere, pages }: Hides, address: string): RuleOf[] {
  if (!isOn(site, address)) return [];
  const here = pages.filter((page) => fits(page.address, address, site));
  return [...everywhere, ...here.flatMap(({ rules }) => rules)].map((rule) => ({ ...rule, site }));
}

/** Is this an address of the site? Also over http: what is hidden there is hidden there. */
export function isOn(site: string, address: string): boolean {
  // What a site makes by itself says so first, like in "blob:https://…".
  const url = URL.parse(address.replace(/^blob:/, ''));
  if (!url) return false;
  return url.host === site || url.hostname === site || url.hostname.endsWith(`.${site}`);
}

/**
 * May a shortcut of the site do something here? Below "github.io" everyone has a place of their own, and
 * those are other sites.
 */
export const isItsOwn = (site: string, address: string): boolean =>
  isOn(site, address) &&
  (!isSharedSuffix(site) || [site, `www.${site}`].includes(URL.parse(address)?.host ?? ''));

/** Longer ones say nothing more about what kind of page it is. */
const LONGEST = 2_000;

/**
 * Does an address look like this one? `{person}` stands for one part of it, and `*` for anything. What
 * is behind a "?" or a "#" only counts when the pattern has one too.
 */
export function fits(pattern: string, address: string, site: string): boolean {
  const url = URL.parse(address);
  if (!url || !(pattern.startsWith('/') ? isOn(site, address) : /^https?:$/.test(url.protocol))) {
    return false;
  }
  const { host, pathname, search, hash } = url;
  const place =
    (pattern.startsWith('/') ? '' : `https://${host}`) +
    withoutEnd(pathname) +
    (pattern.includes('?') ? search : '') +
    (pattern.includes('#') ? hash : '');
  const small = (text: string) => text.slice(0, LONGEST).toLowerCase();
  return isLike(small(withoutEnd(pattern)), small(place));
}

const withoutEnd = (path: string) => path.replace(/(?<=.)\/$/, '');

/**
 * Keeps every place that it can have come to so far, and takes one part of the pattern after the other.
 * So no address, however odd, can make this slow.
 */
function isLike(pattern: string, place: string): boolean {
  let ends = new Set([0]);
  for (const part of pattern.split(/(\*|\{[^{}]*\})/).filter(Boolean)) {
    const next = new Set<number>();
    if (part === '*') {
      for (let at = Math.min(...ends); at <= place.length; at++) next.add(at);
    } else if (part.startsWith('{')) {
      let isInside = false;
      for (let at = 0; at <= place.length; at++) {
        if (isInside) next.add(at);
        isInside = (isInside || ends.has(at)) && !'/?#'.includes(place[at] ?? '/');
      }
    } else {
      for (const at of ends) if (place.startsWith(part, at)) next.add(at + part.length);
    }
    if (next.size === 0) return false;
    ends = next;
  }
  return ends.has(place.length);
}

/** Why this can't be the address of a kind of page. */
export function problemIn(pattern: string): string | undefined {
  if (!/^(?:\/|https:\/\/)/.test(pattern)) {
    return `"${pattern}" is not the start of an address. Write it like "/in/{person}".`;
  }
  return /[{}]/.test(pattern.replaceAll(/\{[a-z]\w*\}/gi, ''))
    ? `"${pattern}" can't be read. {person} stands for one part of an address, and * for anything.`
    : undefined;
}

/** What the second one does not hide any more, in words. Empty when it hides at least as much. */
export function lostIn(old: Hides, next: Hides): string[] {
  const covers = (rules: Rule[], { hide, linksTo }: Rule) =>
    rules.some(
      (one) => one.hide === hide && (one.linksTo === undefined || one.linksTo === linksTo),
    );
  const at = (address: string) =>
    next.pages.filter((page) => page.address === address).flatMap(({ rules }) => rules);
  return [
    ...old.everywhere.filter((rule) => !covers(next.everywhere, rule)).map(say),
    ...old.pages.flatMap(({ address, rules }) =>
      rules
        .filter((rule) => !covers([...next.everywhere, ...at(address)], rule))
        .map((rule) => `${say(rule)} on ${address}`),
    ),
  ];
}

/** What it hides, a line for each. */
export const inWords = ({ everywhere, pages }: Hides): string[] => [
  ...everywhere.map((rule) => `${say(rule)} everywhere`),
  ...pages.flatMap(({ address, rules }) =>
    rules.map((rule) => {
      const { name: _, ...what } = rule;
      const called = rule.name && rule.name !== rule.hide ? ` (${say(what)})` : '';
      return `${say(rule)} on ${address}${called}`;
    }),
  ),
];

const say = ({ hide, linksTo, name }: Rule) =>
  name ?? (linksTo === undefined ? hide : `${hide} in links to ${linksTo}`);
