import { fits, type Hides, isOn, type RuleOf, rulesAt } from '@matcha/manifest';
import { MatchaError, type Thing } from '@matcha/protocol';
import type { ToHide } from './hide.ts';
import { emailsIn, imagesIn, isImage, numberOf, phonesIn, type Span } from './personal.ts';

/** A manifest, or why nobody can read it. Then it is safer to show nothing of its site. */
export type Ruling = Hides | Unreadable;
export interface Unreadable {
  site: string;
  problem: string;
}

/** What was seen on a site before, and helps to know it again. */
interface Known {
  phones: Set<string>;
  /** The addresses of its images, and other hosts that they come from. */
  images: Set<string>;
  hosts: Set<string>;
}

/** The oldest go first. */
const MOST = 5_000;
function keep(all: Set<string>, one: string): void {
  all.add(one);
  if (all.size > MOST) for (const oldest of all) return void all.delete(oldest);
}

/** Knows what the manifests want hidden, on which page. */
export class Censor {
  #rulings: Ruling[] = [];
  readonly #sites = new Map<string, Known>();
  /** What the agent wrote by itself. There is no point in hiding that from it. */
  readonly #said = new Set<string>();

  /** They can change at any time. */
  follow(rulings: Ruling[]): void {
    this.#rulings = rulings;
  }

  /** The agent wrote this, so it has what is in there. */
  heard(text: string): void {
    if (this.#rulings.length === 0) return;
    for (const { from, to } of emailsIn(text)) keep(this.#said, text.slice(from, to).toLowerCase());
    for (const { from, to } of phonesIn(text, () => true)) {
      keep(this.#said, numberOf(text.slice(from, to)));
    }
  }

  /** What to hide of a page, from its own address and those of the pages in it. */
  at(addresses: string[]): Veil {
    if (this.#rulings.length === 0) return NOTHING;
    const rules = addresses.flatMap((address) =>
      this.#rulings.flatMap((ruling): RuleOf[] => {
        const { site } = ruling;
        if ('problem' in ruling) {
          if (isOn(site, address)) throw unreadable(ruling);
          return [];
        }
        const here = rulesAt(ruling, address);
        // Its images come from there, so they are still its images when someone opens one.
        const host = URL.parse(address)?.host ?? '';
        return this.#sites.get(site)?.hosts.has(host) ? [...here, { hide: 'image', site }] : here;
      }),
    );
    if (rules.length === 0) return NOTHING;
    const known = [...new Set(rules.map(({ site }) => site))].map((site) => this.#of(site));
    return new Veil(rules, known, this.#said);
  }

  /** A page showed an image from there. */
  sawImage(page: string, image: string): void {
    for (const ruling of this.#rulings) {
      if ('problem' in ruling || !rulesAt(ruling, page).some(({ hide }) => hide === 'image')) {
        continue;
      }
      const { images, hosts } = this.#of(ruling.site);
      const url = URL.parse(image);
      if (!url || !/^https?:$/.test(url.protocol)) continue;
      keep(images, url.href);
      if (!isOn(ruling.site, image)) keep(hosts, url.host);
    }
  }

  #of(site: string): Known {
    const known = this.#sites.get(site) ?? {
      phones: new Set(),
      images: new Set(),
      hosts: new Set(),
    };
    this.#sites.set(site, known);
    return known;
  }
}

export const unreadable = ({ site, problem }: Unreadable) =>
  new MatchaError(
    'BAD_INPUT',
    `The manifest of ${site} has a mistake, so Matcha shows nothing of this site. ${problem}`,
    { next: `manifest ${site}` },
  );

export const inPlaceOf = (thing: Thing) => `[hidden: ${thing}]`;

/** What is hidden on one page. */
export class Veil {
  readonly rules: RuleOf[];
  readonly #known: Known[];
  readonly #said: Set<string>;

  constructor(rules: RuleOf[], known: Known[], said: Set<string>) {
    this.rules = rules;
    this.#known = known;
    this.#said = said;
  }

  hides(thing: Thing): boolean {
    return this.rules.some(({ hide }) => hide === thing);
  }

  /** Whose rule this is, to say so. */
  whose(thing: Thing): string {
    return this.rules.find(({ hide }) => hide === thing)?.site ?? '';
  }

  readonly isImage = (address: string): boolean => isImage(address, this.#isKnownImage);

  readonly #isKnownImage = ({ href, host }: URL): boolean =>
    this.#known.some(({ images, hosts }) => images.has(href) || hosts.has(host));

  /**
   * Which images on a page are hidden, and what the manifest calls each: one name for each link, or
   * nothing for one that may be seen. `missing` are those that the manifest has a name for, and that are
   * not there. Then the site has changed and any of them can be it, so all of them are hidden.
   */
  images(links: (string | undefined)[]): { names: (string | undefined)[]; missing: string[] } {
    const rules = this.rules.filter(({ hide }) => hide === 'image');
    const isIt = ({ linksTo, site }: RuleOf, link?: string) =>
      linksTo === undefined || (link !== undefined && fits(linksTo, link, site));
    const missing =
      links.length === 0 || rules.some(({ linksTo }) => linksTo === undefined)
        ? []
        : rules.filter((rule) => rule.name && !links.some((link) => isIt(rule, link)));
    const names = links.map((link) => {
      const rule = rules.find((one) => isIt(one, link));
      return rule || missing.length > 0 ? (rule?.name ?? 'image') : undefined;
    });
    return { names, missing: missing.flatMap(({ name }) => name ?? []) };
  }

  /** Hides it in any plain data. `names` says what there was. */
  hide<T>(data: T): { value: T; names: Thing[] } {
    if (this.rules.length === 0) return { value: data, names: [] };
    const names = new Set<Thing>();
    const walk = (value: unknown, called = ''): unknown => {
      if (typeof value === 'string') return this.#hideIn(value, names, called);
      if (Array.isArray(value)) {
        // Lines belong together: what is in one can say what is in the next.
        if (value.length > 1 && value.every((one) => typeof one === 'string')) {
          const all = this.#hideIn(value.join('\n'), names, called).split('\n');
          if (all.length === value.length) return all;
        }
        return value.map((one) => walk(one, called));
      }
      if (typeof value !== 'object' || value === null) return value;
      return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, walk(one, key)]));
    };
    return { value: walk(data) as T, names: [...names] };
  }

  /** What is hidden in texts that follow each other on the screen, to cover it there. */
  find(texts: string[]): ToHide[] {
    const found = new Map<string, ToHide>();
    if (!this.hides('email') && !this.hides('phone')) return [];
    // What is one word to someone who looks can be many texts. But most are not, and the next text would
    // only make it longer, so that comes last.
    for (const glue of ['\n', ' ', '']) {
      const all = texts.join(glue);
      for (const { from, to, thing } of this.#spansIn(all)) {
        // Between them there can be no more than this, so nothing far away gets in.
        if (thing === 'image' || (glue === '' && thing === 'phone')) continue;
        const value = all.slice(from, to).replaceAll('\n', '');
        if (glue === '' && [...found.keys()].some((one) => value.includes(one))) continue;
        found.set(value, { name: thing, value });
      }
    }
    return [...found.values()];
  }

  #spansIn(text: string, called = ''): (Span & { thing: Thing })[] {
    const before = called && `${called}: `;
    const all = before + text;
    const named = (thing: Thing, spans: Span[]) => {
      if (!this.hides(thing)) return [];
      return spans
        .map(({ from, to }) => ({ thing, from: from - before.length, to: to - before.length }))
        .filter(({ from }) => from >= 0);
    };
    const wasSaid = ({ from, to, thing }: Span & { thing: Thing }) => {
      const value = text.slice(from, to);
      return this.#said.has(thing === 'phone' ? numberOf(value) : value.toLowerCase());
    };
    const isKnown = (number: string) => this.#known.some(({ phones }) => phones.has(number));
    const phones = this.hides('phone') ? named('phone', phonesIn(all, isKnown)) : [];
    const found = [
      ...(this.hides('image') ? named('image', imagesIn(all, this.#isKnownImage)) : []),
      ...(this.hides('email') ? named('email', emailsIn(all)) : []),
      ...phones,
    ].filter((one) => !wasSaid(one));
    for (const { from, to, thing } of found) {
      if (thing !== 'phone') continue;
      for (const { phones } of this.#known) keep(phones, numberOf(text.slice(from, to)));
    }
    found.sort((a, b) => a.from - b.from || b.to - a.to);
    let end = 0;
    return found.filter(({ from, to }) => {
      if (from < end) return false;
      end = to;
      return true;
    });
  }

  #hideIn(text: string, names: Set<Thing>, called: string): string {
    if (text.length < 6) return text;
    let [safe, at] = ['', 0];
    for (const { from, to, thing } of this.#spansIn(text, called)) {
      names.add(thing);
      const before = text.slice(at, from);
      // A number in data has no quotes, and what comes in its place needs them.
      const isBare =
        thing === 'phone' && /"\s*:\s*$/.test(before) && /^\s*[,}\]]/.test(text.slice(to, to + 5));
      safe += before + (isBare ? `"${inPlaceOf(thing)}"` : inPlaceOf(thing));
      at = to;
    }
    return safe + text.slice(at);
  }
}

const NOTHING = new Veil([], [], new Set());
