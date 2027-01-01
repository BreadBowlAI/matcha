import {
  blankName,
  fillSteps,
  isConfirmed,
  isSame,
  kindAt,
  leadsTo,
  type Move,
  moveFor,
  namesIn,
  namesInSteps,
  newMap,
  type PageKind,
  type Visit as Place,
  type SiteMap,
  settable,
  valuesIn,
  visitFor,
  withoutBlank,
  withoutMove,
  withPage,
} from '@matcha/blanks';
import {
  commandIn,
  finishAddress,
  type InputOf,
  inQuotes,
  MatchaError,
  type OutputOf,
  originOf,
  parseAddress,
  type SecretInfo,
} from '@matcha/protocol';
import { askAtCheck, BOT_CHECK, isBotCheck } from './bots.ts';
import { noTab } from './names.ts';
import { cut, linesWith, mentions, START_OF_PAGE, withoutRefs } from './outline.ts';
import type { Found, Look, Moved, Principal, Runner, SiteMaps } from './ports.ts';
import { sideBySide } from './side-by-side.ts';

/** A page that did not move is not looked up again for this long. */
const SAME_MS = 60 * 60_000;
/** How every answer starts that is only a guess. */
const UNSURE = 'Not sure';
export const isUnsure = (problem: string) => problem.startsWith(UNSURE);
/** Of a list that is only a guess. */
const SOME_GUESSED = 3;
const LINES_ONLY =
  'These are the heading and the lines with your words. If they answer you, you are done.';
/** Sites need a moment before a change shows for everyone. */
const CHECKS = [0, 700, 2000];
const NO_LESSON = { learned: [], moves: [], problems: [] };

export interface Needs {
  maps: SiteMaps;
  runner: (tenant: string, env: string) => Promise<Runner>;
  /** Only-me environments leave nothing behind for others to read. */
  isOnlyMe: (tenant: string, env: string) => Promise<boolean>;
  signInAgain: (
    tenant: string,
    env: string,
    site: string,
    runner: Runner,
  ) => Promise<string | undefined>;
  loginFor: (
    tenant: string,
    env: string,
    site: string,
    runner: Runner,
  ) => Promise<SecretInfo | undefined>;
}

type At = OutputOf<'at'>;
interface Here {
  who: Principal;
  env: string;
  host: string;
  origin: string;
  runner: Runner;
  /** What has to happen only once, when many pages are read together. */
  once: Map<string, Promise<unknown>>;
}

/** Pages that are read together often need the same login. One signs in, and the others wait. */
function once<T>({ once: all, host }: Here, what: string, work: () => Promise<T>): Promise<T> {
  const key = `${host} ${what}`;
  const known = all.get(key) as Promise<T> | undefined;
  if (known) return known;
  const made = work();
  all.set(key, made);
  return made;
}

/** Pages as forms with blanks: name one to read it, give it a value to change it. */
export class Blanks {
  readonly #needs: Needs;
  readonly #same = new Map<string, number>();

  constructor(needs: Needs) {
    this.#needs = needs;
  }

  async at(who: Principal, { env, url, blanks, limit, max }: InputOf<'at'>) {
    const { wanted, given } = readWords(blanks);
    const target = parseAddress(finishAddress(url));
    if (!target?.host) throw new MatchaError('BAD_INPUT', `${url} is not an address.`);
    const { host, origin } = target;
    const map = (await this.#needs.maps.find(who.tenant, host)) ?? newMap(host);
    const place = visitFor(map, target.href, given, wanted);
    const changes = Object.entries(place.changes);
    if (changes.length > 0 && who.may !== 'act') {
      throw new MatchaError('NOT_ALLOWED', 'This key can only read.');
    }
    const runner = await this.#needs.runner(who.tenant, env);
    const here: Here = { who, env, host, origin, runner, once: new Map() };
    const asked = [...new Set([...wanted, ...Object.keys(place.changes)])];
    // With only an address, everything that is known there.
    const names = asked.length > 0 ? asked : Object.keys(place.kinds[0]?.blanks ?? {});
    const answer = await this.#read(here, { ...place, map }, names, limit);

    const { kind } = answer;
    const moved = changes.map(([name, to]) => ({ name, from: answer.values[name] ?? '', to }));
    const todo = answer.problems.length > 0 || !kind ? [] : moved.filter((one) => !isDone(one));
    if (answer.problems.length === 0) {
      answer.already.push(...moved.filter(isDone).map(({ name }) => name));
    }
    // All of them or none. Half of it done would be harder to put right.
    const stuck = todo.filter(({ name, from, to }) => !moveOf(kind, name, from, to));
    answer.problems.push(
      ...stuck.map(({ name, from }) => ({
        name,
        teach: false,
        problem: unmoved(name, from, kind?.blanks[name]?.moves),
      })),
    );
    if (stuck.length > 0 && stuck.length < todo.length) {
      const others = todo.filter((one) => !stuck.includes(one)).map(({ name }) => name);
      answer.notices.push(`Nothing was changed, so ${others.join(', ')} is still as it was.`);
    }
    for (const [at, one] of todo.entries()) {
      if (stuck.length > 0 || !kind) break;
      await this.#change(here, answer, kind, one);
      if (answer.problems.length === 0) continue;
      const others = todo.slice(at + 1).map(({ name }) => name);
      if (others.length > 0) answer.notices.push(`Not tried after that: ${others.join(', ')}.`);
      break;
    }
    const { kind: _, ...output } = answer;
    const isNew = names.length === 0;
    if (isNew) output.notices.push('Matcha knows nothing on this page yet.');
    if (limit && !output.rows) {
      output.notices.push('--limit only counts for a list that Matcha has learned.');
    }
    const teachable = output.problems.filter(({ teach }) => teach).map(({ name }) => name);
    if (isNew || output.problems.length > 0) {
      output.look ??= start(await here.runner.open(answer.url), teachable, max);
    }
    const page = output.look?.page.toLowerCase() ?? '';
    for (const one of output.problems) {
      const isAnswer = one.teach && !Object.hasOwn(place.changes, one.name);
      if (isAnswer && page.includes(one.name.replaceAll('_', ' ').toLowerCase())) one.shown = true;
    }
    if (output.look && isBotCheck(output.look.title, output.look.url)) {
      const problems = output.problems.slice(0, 1).map(({ name }) => ({ name, teach: false }));
      return {
        ...{
          ...output,
          look: { ...output.look, notices: [] },
          notices: [],
          what: names.join(', '),
        },
        problems: problems.map((one) => ({ ...one, problem: BOT_CHECK })),
        next: askAtCheck(output.look.url, output.look.tab),
      };
    }
    const words = (isNew ? ['title'] : teachable)
      .map(
        (name) => `${name}="<what it ${Object.hasOwn(place.changes, name) ? 'is now' : 'says'}>"`,
      )
      .join(' ');
    return {
      ...output,
      ...(output.look && words && { next: `learn ${output.look.tab} ${words}` }),
      what: [...names, ...output.changed.flatMap(({ did }) => did)].join(', '),
    };
  }

  /** The same names on many pages, side by side. It changes nothing, and leaves no tabs behind. */
  async read(who: Principal, { env, urls, names: said, max }: InputOf<'read'>) {
    const change = said.find((name) => name.includes('='));
    if (change) {
      throw new MatchaError('BAD_INPUT', `"read" changes nothing. For ${change}, name one page.`, {
        next: `${urls[0]} ${change}`,
      });
    }
    const pages = urls.map((asked) => {
      const target = parseAddress(finishAddress(asked));
      if (!target?.host) throw new MatchaError('BAD_INPUT', `${asked} is not an address.`);
      return { asked, target };
    });
    // "Latest version" is as good as latest_version.
    const names = [...new Set(said.map(plainName))];
    const words = names.map((name) => name.replaceAll('_', ' '));
    const hosts = [...new Set(pages.map(({ target }) => target.host))];
    const maps = new Map(
      await Promise.all(
        hosts.map(async (host) => {
          const map = (await this.#needs.maps.find(who.tenant, host)) ?? newMap(host);
          return [host, map] as const;
        }),
      ),
    );
    const runner = await this.#needs.runner(who.tenant, env);
    const shared: Here['once'] = new Map();
    const tired = new Set<string>();
    const notices = new Set<string>();

    const readOne = async ({ asked, target }: (typeof pages)[number]) => {
      const { host, origin, href } = target;
      const nothing = { asked, url: href, values: {} };
      const without = (problem: string) => ({
        ...nothing,
        problems: [{ name: names.join(', '), problem, shown: false }],
      });
      if (tired.has(host)) return without(`${host} asked for a pause, so this was not read.`);
      try {
        const map = maps.get(host) ?? newMap(host);
        const here: Here = { who, env, host, origin, runner, once: shared };
        const place = { ...visitFor(map, href, {}, names), map };
        const answer = await this.#read(here, place, names, undefined);
        for (const notice of answer.notices) notices.add(notice);
        const { url, values, rows } = answer;
        const page = { asked, url, values, ...(rows && { rows }) };
        const open = answer.problems.filter(({ teach }) => teach).map(({ name }) => name);
        if (open.length === 0) {
          return { ...page, problems: answer.problems.map((one) => ({ ...one, shown: false })) };
        }

        const seen = await runner.glance(
          url,
          open.map((name) => name.replaceAll('_', ' ')),
        );
        if ((seen.status ?? 200) >= 400) throw new Refused(host, seen.status ?? 0);
        if (isBotCheck(seen.title, seen.url)) {
          const open = `matcha ${commandIn(env, `open ${href}`)}`;
          return { ...without(`${BOT_CHECK} A person can, in a tab: ${open}`), title: seen.title };
        }
        const lines = linesWith(seen.lines, words).map(withoutRefs);
        const text = lines.join('\n');
        const { text: shown, left_out } = cut(lines, max);
        return {
          ...page,
          ...{ url: seen.url, title: seen.title, lines: shown, ...(left_out > 0 && { left_out }) },
          problems: open.map((name) => {
            const word = name.replaceAll('_', ' ');
            const unsure = answer.problems.find(
              (one) => one.name === name && isUnsure(one.problem),
            );
            if (unsure) return { name, problem: unsure.problem, shown: mentions(text, word) };
            return mentions(text, word)
              ? { name, problem: `Matcha has not learned ${name} here yet.`, shown: true }
              : { name, problem: `The page does not say "${word}".`, shown: false };
          }),
        };
      } catch (error) {
        if (!(error instanceof MatchaError) || ['INTERNAL', 'LOCKED'].includes(error.code)) {
          throw error;
        }
        if (error instanceof Refused && error.isPause) tired.add(host);
        return without(error.message);
      }
    };
    const read = await sideBySide(pages, ({ target }) => target.host, readOne);
    const unknown = read.find((page) => 'lines' in page);
    return {
      pages: read,
      notices: [...notices],
      ...(unknown && { next: `open ${unknown.asked}` }),
      what: names.join(', '),
    };
  }

  /** Reads what is known, and explains what is not. */
  async #read(
    here: Here,
    place: Place & { map: SiteMap },
    names: string[],
    limit: number | undefined,
  ) {
    const { runner, origin } = here;
    const address = origin + place.address;
    const isKnown = (name: string) => place.kinds.some(({ blanks }) => Object.hasOwn(blanks, name));
    const fromAddress = names.filter((name) => Object.hasOwn(place.values, name));
    const toRead = names.filter((name) => !fromAddress.includes(name) && isKnown(name));
    const strange = names.filter((name) => !fromAddress.includes(name) && !isKnown(name));
    const values = Object.fromEntries(fromAddress.map((name) => [name, place.values[name] ?? '']));
    const answer: At & { kind?: PageKind | undefined } = {
      ...{ url: address, values, more: false, changed: [], already: [], notices: [] },
      problems: strange.map((name) => ({
        ...{ name, teach: true },
        problem: `Matcha does not know ${name} on this page yet.${
          Object.hasOwn(place.changes, name)
            ? ' Say what it is now, and then change it by hand in that tab. Next time it is one command.'
            : ''
        }`,
      })),
    };
    if (toRead.length === 0) return answer;

    const others = place.map.pages.filter((kind) => !place.kinds.includes(kind));
    const visit = {
      ...{ address, kinds: place.kinds, others },
      ...{ values: place.values, names: toRead, limit },
    };
    let found = await runner.read(visit);
    if (found.signed_out) {
      const again = await once(here, 'sign in', () =>
        this.#needs.signInAgain(here.who.tenant, here.env, here.host, runner),
      );
      if (again) {
        found = await runner.read(visit);
        answer.notices.push(`Signed in again with ${again}.`);
      }
      if (found.signed_out) await this.#mustSignIn(here);
    }
    const isNothing = Object.keys(found.values).length + found.rows.length === 0;
    if (isNothing && (found.status ?? 200) >= 400) throw new Refused(here.host, found.status ?? 0);
    // Some addresses lead to a page of another kind, and that may be known as well.
    const other = Object.keys(found.missing).length > 0 && kindAt(place.map, found.url);
    if (other && !place.kinds.includes(other)) {
      const there = { ...visit, address: found.url, kinds: [other], others: [] };
      const better = await runner.read(there);
      if (Object.keys(better.missing).length < Object.keys(found.missing).length) {
        found = better;
        answer.kind = other;
      }
    } else if (Object.keys(found.missing).length > 0) {
      const again = await this.#findAgain(here, place, found);
      if (again) {
        const better = await runner.read({ ...visit, kinds: [again], others: [] });
        const lost = Object.keys(found.missing).filter((name) => !better.missing[name]);
        if (lost.length > 0) {
          await this.#save(here, again);
          answer.notices.push(
            `This site looks different now. Matcha found ${lost.join(', ')} again by itself.`,
          );
          found = better;
          answer.kind = again;
        }
      }
    }
    answer.kind ??= [...place.kinds, ...others][found.kind];
    answer.url = found.url;
    answer.notices.push(...found.notices);
    answer.by = found.by;
    if (answer.kind && !valuesIn(answer.kind.address, found.url)) {
      answer.problems.push(
        ...guessed(here.host + answer.kind.address, found),
        ...problemsWith(found),
      );
      return answer;
    }
    answer.more = found.more;
    Object.assign(answer.values, found.values);
    if (found.rows.length > 0) answer.rows = found.rows;
    answer.problems.push(...problemsWith(found));
    if (found.apart.length > 0) {
      const names = found.apart.join(', ');
      answer.notices.push(`Another list on this page has ${names}. Ask for that by name, alone.`);
    }
    answer.notices.push(...doubts(answer.kind, found));
    return answer;
  }

  async #mustSignIn({ who, env, host, runner }: Here): Promise<never> {
    const login = await this.#needs.loginFor(who.tenant, env, host, runner);
    throw new MatchaError('LOGIN_EXPIRED', `${host} wants you to sign in.`, {
      next: login ? `sign-in ${login.name}` : `open ${originOf(host)}`,
    });
  }

  /** Only when it is worth it: most of the time a page just doesn't have what was asked for. */
  async #findAgain(here: Here, { kinds }: Place, found: Found): Promise<PageKind | undefined> {
    const kind = kinds[found.kind];
    if (!kind || kind.examples.length < 2 || !valuesIn(kind.address, found.url)) return undefined;
    const names = Object.keys(found.missing);
    const key = JSON.stringify([here.who.tenant, here.host, kind.address, names]);
    if (Date.now() - (this.#same.get(key) ?? 0) < SAME_MS) return undefined;
    const again = await once(here, key, () =>
      here.runner.findAgain(kind, names, here.origin).catch(() => undefined),
    );
    if (!again) this.#same.set(key, Date.now());
    return again;
  }

  /** Does what was seen to work before, once, and then looks if it is true now. */
  async #change(here: Here, answer: At, kind: PageKind, { name, from, to }: Moved) {
    const { runner } = here;
    const move = moveOf(kind, name, from, to);
    if (!move) return;
    const others = namesInSteps(move.steps);
    const look = await runner.open(answer.url);
    const visit = { address: answer.url, kinds: [kind], values: {}, names: [name] };
    const extra = others.filter((one) => answer.values[one] === undefined);
    const more = extra.length > 0 ? await runner.read({ ...visit, names: extra }) : undefined;
    const known = { ...more?.values, ...answer.values };
    const { did, problem } = await runner.perform(look.tab, fillSteps(move.steps, to, known));
    let now: string | undefined;
    for (const wait of did.length > 0 ? CHECKS : []) {
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      now = (await runner.read(visit).catch(() => undefined))?.values[name];
      if (now !== undefined && isSame(now, to)) {
        answer.values[name] = now;
        answer.changed.push({ name, from, to: now, did });
        await runner.close(look.tab).catch(() => {});
        return;
      }
    }
    // It led nowhere, so nobody should be sent there again.
    await this.#save(here, withoutMove(kind, name, move));
    const done = did.length > 0 ? `Did this: ${did.join(', ')}. ` : '';
    const why = problem ?? `But the page says ${now === undefined ? 'nothing' : `"${now}"`}.`;
    answer.look = start(await runner.look(look.tab));
    answer.problems.push({
      name,
      teach: false,
      problem: `${done}${why} Look at ${look.tab} before you try again. Finish it there by hand, and Matcha remembers the new way.`,
    });
  }

  async learn(who: Principal, { env, tab, blanks }: InputOf<'learn'>) {
    if (await this.#needs.isOnlyMe(who.tenant, env)) {
      throw new MatchaError(
        'NOT_ALLOWED',
        'Matcha learns nothing in an only-me environment, because other agents can use what it knows.',
        { next: `look ${tab}` },
      );
    }
    const { told, forget } = readLesson(blanks);
    const runner = await this.#needs.runner(who.tenant, env);
    const info = (await runner.tabs()).find((one) => one.tab === tab);
    if (!info) throw noTab(tab);
    const url = parseAddress(info.url);
    if (!url?.host) throw new MatchaError('BAD_INPUT', `${tab} is not on a website.`);
    const { host, origin } = url;
    const map = (await this.#needs.maps.find(who.tenant, host)) ?? newMap(host);
    const known = kindAt(map, info.url);
    const forgotten = forget.filter((name) => known && Object.hasOwn(known.blanks, name));
    const less = known && forgotten.reduce(withoutBlank, known);
    const here = { who, env, host, origin, runner };
    if (less && forgotten.length > 0) await this.#save(here, less);
    if (Object.keys(told).length === 0) {
      const page = host + (known?.address ?? url.pathname);
      return { ...{ what: forgotten.join(', '), page, forgotten }, ...NO_LESSON };
    }
    const taught = await runner.teach(tab, less ? withPage(map, less) : map, told);
    const { kind, old, learned, lessons, moves, values, ...problems } = taught;
    if (learned.length > 0) await this.#save(here, kind, old);
    const { absent, vague, few, unpicked } = problems;
    return {
      what: [...learned, ...forgotten].join(', '),
      page: host + kind.address,
      forgotten,
      learned: learned.map((name) => {
        const blank = kind.blanks[name];
        const isPointed = told[name]?.[0]?.startsWith('@') && values[name] !== undefined;
        return {
          ...{ name, pages: lessons[name] ?? 0, sure: !blank || isConfirmed(blank) },
          ...(isPointed && { is: values[name] }),
        };
      }),
      moves: moves.map(({ name, from, to }) => ({ name, from, to })),
      problems: [
        ...absent.map((name) => ({
          name,
          problem: `Can't find ${JSON.stringify(told[name]?.join(', '))} in ${tab}. Write it exactly as the page shows it, or point at it: ${name}=@e3`,
        })),
        ...vague.map((name) => ({
          name,
          problem: `Several things here are ${told[name]?.[0]}. Point at the one you mean: ${name}=@e3`,
        })),
        ...unpicked.map((name) => ({
          name,
          problem: `${told[name]?.[0]} is a choice here, but another one is picked. Say the one that is picked now, or point at the group: ${name}=@e3`,
        })),
        ...few.map((name) => ({
          name,
          problem: `${name} is a list here. Give two of its values: ${name}="…" ${name}="…"`,
        })),
      ],
    };
  }

  /** What is known about a site. Never what its pages said. */
  async map(who: Principal, { site }: InputOf<'map'>): Promise<OutputOf<'map'>> {
    const host = parseAddress(finishAddress(site.toLowerCase()))?.host ?? site;
    const map = await this.#needs.maps.find(who.tenant, host);
    return {
      site: host,
      pages: (map?.pages ?? []).map((page) => ({
        address: page.address,
        in_address: namesIn(page.address),
        blanks: Object.entries(page.blanks).map(([name, blank]) => ({
          ...{ name, list: blank.rows !== undefined, pages: blank.lessons, on: blank.on },
          ...{ sure: isConfirmed(blank), can_be: settable(blank.moves) },
        })),
        leads_to: leadsTo(map ?? newMap(host), page),
      })),
    };
  }

  /** Learns from what the agent does anyway. It never gets in the way: no answer is fine too. */
  async watch(who: Principal, env: string, { tab, url }: Look | { tab: string; url: string }) {
    const { host, origin } = parseAddress(url) ?? {};
    if (!host || !origin) return [];
    try {
      const map = await this.#needs.maps.find(who.tenant, host);
      if (!map || (await this.#needs.isOnlyMe(who.tenant, env))) return [];
      const runner = await this.#needs.runner(who.tenant, env);
      const seen = await runner.watch(tab, map);
      if (!seen) return [];
      if (seen.moves.length > 0) await this.#save({ who, env, host, origin, runner }, seen.kind);
      const page = host + new URL(url).pathname;
      return [
        ...seen.moves.map(
          ({ name, to }) =>
            `Matcha saw how you changed ${name}. Next time, in one command: matcha ${page} ${name}=${inQuotes(to)}`,
        ),
        ...seen.unclear.map(
          (name) =>
            `Matcha saw ${name} change, but not clearly enough to do it by itself. So change that one by hand.`,
        ),
        ...seen.unsaved.map(
          ({ name, from, to }) =>
            `${name} is "${to}" here now, but a fresh page still says "${from}". Is there something like a Save button?`,
        ),
      ];
    } catch {
      return [];
    }
  }

  async #save({ who, env, host }: Omit<Here, 'once'>, kind: PageKind, old?: string): Promise<void> {
    if (await this.#needs.isOnlyMe(who.tenant, env)) return;
    const change = (map: SiteMap | undefined) => withPage(map ?? newMap(host), kind, old);
    await this.#needs.maps.change(who.tenant, host, change);
  }
}

/** Splits the words after an address: `title` asks, and `status=closed` says what has to be true. */
function readWords(words: string[]) {
  const wanted: string[] = [];
  const given: Record<string, string> = {};
  for (const word of words) {
    const { name, value } = split(word);
    if (value === undefined) wanted.push(name);
    else given[name] = value;
  }
  return { wanted, given };
}

/**
 * The same words, but about how things are now. Two values for one name make it a list, and
 * nothing after the "=" forgets it.
 */
function readLesson(words: string[]) {
  const told: Record<string, string[]> = {};
  const forget: string[] = [];
  for (const word of words) {
    const { name, value } = split(word);
    if (value === undefined) {
      throw new MatchaError('BAD_INPUT', `Say what ${name} is on this page: ${name}="…"`);
    }
    if (value) told[name] = [...(told[name] ?? []), value];
    else forget.push(name);
  }
  return { told, forget };
}

export const plainName = (said: string) => {
  const name = said.trim().toLowerCase().replaceAll(/\s+/g, '_');
  return blankName.safeParse(name).success ? name : said.trim();
};

function split(word: string): { name: string; value?: string } {
  const [said = '', ...value] = word.split('=');
  const name = plainName(said);
  const parsed = blankName.safeParse(name);
  if (!parsed.success) {
    throw new MatchaError('BAD_INPUT', `${name}: ${parsed.error.issues[0]?.message}`);
  }
  return value.length > 0 ? { name, value: value.join('=').trim() } : { name };
}

/** The page is not what was asked for, so there is nothing to teach. And asking twice is not polite. */
class Refused extends MatchaError {
  /** The site wants fewer visits, or none for now. */
  readonly isPause: boolean;

  constructor(host: string, status: number) {
    const why =
      status === 429
        ? 'too many requests. Wait a little, and then ask once more.'
        : status >= 500
          ? 'something is wrong over there. Try it later.'
          : 'it does not want to show this page.';
    if (status === 404 || status === 410) {
      super('NOT_FOUND', `${host} has no such page. It answered ${status}.`);
    } else super('SITE_CHANGED', `${host} answered ${status}: ${why}`);
    this.isPause = status === 429 || status === 503;
  }
}

const isDone = ({ from, to }: Moved) => isSame(from, to);
const moveOf = (kind: PageKind | undefined, name: string, from: string, to: string) =>
  moveFor(kind?.blanks[name]?.moves ?? [], from, to);

const problemsWith = ({ missing }: Found): At['problems'] =>
  Object.entries(missing).map(([name, guesses]) => ({
    ...{ name, teach: true },
    problem:
      guesses.length > 0
        ? `${UNSURE} about ${name}. It could be ${guesses.map(inQuotes).join(' or ')}.`
        : `This page does not seem to have ${name}.`,
  }));

/** Nobody taught this page. What a page like it would say here helps to look, but it is no answer. */
function guessed(like: string, { values, rows }: Found): At['problems'] {
  const lists = Object.keys(rows[0] ?? {}).map((name) => {
    const all = rows.flatMap((row) => row[name] ?? []);
    return [name, all.slice(0, SOME_GUESSED), all.length] as const;
  });
  const all = [...Object.entries(values).map(([name, one]) => [name, [one], 1] as const), ...lists];
  return all.map(([name, some, count]) => {
    const listed = some.map(inQuotes).join(', ');
    const more = count > some.length ? `, and ${count - some.length} more` : '';
    const problem = `${UNSURE}: ${name} could be ${listed}${more}. Nobody taught this page, and it was read like ${like}. Look if it is right, and teach it.`;
    return { name, problem, teach: true };
  });
}

/** Whatever is less than sure, the agent hears it. */
function doubts(kind: PageKind | undefined, { values, rows, by }: Found): string[] {
  const names = [...Object.keys(values), ...Object.keys(rows[0] ?? {})];
  if (!kind || names.length === 0) return [];
  const { blanks } = (by === 'data' && kind.data) || kind;
  const once = names.filter((name) => blanks[name] && !isConfirmed(blanks[name]));
  if (once.length === 0) return [];
  return [
    `Learned from one page only: ${once.join(', ')}. "learn" it on a second page, and it is sure.`,
  ];
}

function unmoved(name: string, from: string, moves: Move[] | undefined): string {
  const known = (moves ?? []).map((one) => `from "${one.from}" to "${one.to}"`);
  const seen = known.length > 0 ? ` It has only seen it go ${known.join(', and ')}.` : '';
  return `${name} is "${from}" now, and Matcha does not know how to change that yet.${seen} Do it once in this tab, and it remembers how.`;
}

/** The start of a page. Or its heading and the lines with these words, when there are any. */
function start({ lines, notices, ...seen }: Look, words: string[] = [], max = START_OF_PAGE) {
  const isThere = (word: string) => lines.some((line) => line.toLowerCase().includes(word));
  const found = words.map((word) => word.replaceAll('_', ' ').toLowerCase()).filter(isThere);
  const shown = found.length > 0 ? linesWith(lines, found) : lines;
  const { text } = cut(shown, max);
  return {
    ...seen,
    notices: found.length > 0 ? [...notices, LINES_ONLY] : notices,
    page: text,
    left_out: lines.join('\n').length - text.length,
  };
}
